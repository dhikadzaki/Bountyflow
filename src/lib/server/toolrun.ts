import { spawn } from "node:child_process";
import crypto from "node:crypto";

export interface ToolResult {
  binary: string;
  args: string[];
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
  error?: string;
}

const MAX_STREAM = 4 * 1024 * 1024;

export interface DockerRunOptions {
  stdin?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: Record<string, string>;
  cwd?: string;
  network?: string;
}

export function toolImage(): string {
  return process.env.BOUNTYFLOW_TOOL_IMAGE || "kalilinux/kali-rolling:latest";
}

export function egressNetwork(): string {
  const name = process.env.BOUNTYFLOW_EGRESS_NETWORK;
  if (!name || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name) ||
      ["bridge", "host", "none"].includes(name)) {
    throw new Error(
      "Network tools require BOUNTYFLOW_EGRESS_NETWORK (a dedicated Docker network with an egress allowlist); unrestricted bridge/host networking is not accepted",
    );
  }
  return name;
}

export function buildDockerArgs(
  binary: string,
  args: string[],
  options: DockerRunOptions,
  name: string,
): string[] {
  if (options.cwd && options.cwd !== "/tmp") {
    throw new Error("Container work directory must be /tmp");
  }
  const command = [
    "run", "--rm", "--pull=never", "--init", "-i",
    "--name", name,
    "--network", options.network ?? "none",
    "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
    "--pids-limit=128", "--memory=512m", "--memory-swap=512m",
    "--cpus=1", "--user=65534:65534",
    "--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=128m,mode=1777",
    "--workdir=/tmp", "--env=HOME=/tmp",
  ];
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) throw new Error("Invalid container environment variable name");
    command.push("--env", `${key}=${value}`);
  }
  return [...command, toolImage(), binary, ...args];
}

function appendCapped(current: string, chunk: string): { value: string; truncated: boolean } {
  if (current.length >= MAX_STREAM) return { value: current, truncated: true };
  const next = current + chunk;
  if (next.length > MAX_STREAM) {
    return {
      value: `${next.slice(0, MAX_STREAM)}\n...[output truncated]`,
      truncated: true,
    };
  }
  return { value: next, truncated: false };
}

async function runHostProcess(
  binary: string,
  args: string[],
  options: DockerRunOptions = {},
): Promise<ToolResult> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? 120_000;
  return new Promise<ToolResult>((resolve) => {
    let child;
    try {
      child = spawn(binary, args, {
        stdio: ["pipe", "pipe", "pipe"],
        detached: true,
        cwd: options.cwd,
        env: { ...process.env, ...(options.env ?? {}) },
      });
    } catch (error) {
      resolve({
        binary,
        args,
        stdout: "",
        stderr: "",
        exitCode: null,
        timedOut: false,
        truncated: false,
        durationMs: Date.now() - started,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;
    let settled = false;

    const finish = (exitCode: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abortHandler);
      resolve({
        binary,
        args,
        stdout,
        stderr,
        exitCode,
        timedOut,
        truncated,
        durationMs: Date.now() - started,
        error,
      });
    };

    const kill = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);

    const abortHandler = () => {
      kill();
      finish(null, "Cancelled");
    };
    options.signal?.addEventListener("abort", abortHandler, { once: true });

    child.stdout?.on("data", (chunk: Buffer) => {
      const result = appendCapped(stdout, chunk.toString("utf8"));
      stdout = result.value;
      truncated = truncated || result.truncated;
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const result = appendCapped(stderr, chunk.toString("utf8"));
      stderr = result.value;
      truncated = truncated || result.truncated;
    });
    child.on("error", (error) => {
      finish(null, error.message);
    });
    child.on("close", (code) => {
      finish(code, timedOut ? "Timed out" : undefined);
    });

    if (options.stdin !== undefined) {
      child.stdin?.write(options.stdin);
    }
    child.stdin?.end();
  });
}

export async function runTool(
  binary: string,
  args: string[],
  options: DockerRunOptions = {},
): Promise<ToolResult> {
  const name = `bountyflow-${crypto.randomUUID()}`;
  const dockerArgs = buildDockerArgs(binary, args, options, name);
  const result = await runHostProcess("docker", dockerArgs, {
    stdin: options.stdin,
    timeoutMs: options.timeoutMs,
    signal: options.signal,
  });
  if (result.timedOut || result.error === "Cancelled") {
    // Killing the CLI is not enough: the daemon can keep the container alive.
    await runHostProcess("docker", ["rm", "-f", name], { timeoutMs: 5_000 });
  }
  if (result.error && result.error !== "Timed out" && result.error !== "Cancelled") {
    throw new Error(`Docker runtime unavailable: ${result.error}`);
  }
  if (result.exitCode === 125) {
    throw new Error(`Docker could not start the tool container: ${result.stderr.trim().slice(0, 500)}`);
  }
  return { ...result, binary, args };
}

export async function runShell(
  command: string,
  options: DockerRunOptions = {},
): Promise<ToolResult> {
  return runTool("/bin/bash", ["-lc", command], options);
}

export async function commandExists(binary: string): Promise<boolean> {
  const result = await runTool("/bin/sh", ["-c", 'command -v "$1" >/dev/null 2>&1', "sh", binary], {
    timeoutMs: 15_000,
    network: "none",
  });
  return result.exitCode === 0;
}

export function shellQuote(value: unknown): string {
  const text =
    typeof value === "string" ? value : JSON.stringify(value ?? null) ?? "";
  if (text.length === 0) return "''";
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

export function interpolateCommand(
  template: string,
  params: Record<string, unknown>,
  inputsJson: string,
): string {
  return template
    .replace(/\{\{\s*input_json\s*\}\}/g, shellQuote(inputsJson))
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
      if (key in params) return shellQuote(params[key]);
      return "''";
    });
}

export function splitArgs(value: unknown): string[] {
  if (typeof value !== "string" || !value.trim()) return [];
  return value.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map((part) => {
    if (
      (part.startsWith('"') && part.endsWith('"')) ||
      (part.startsWith("'") && part.endsWith("'"))
    ) {
      return part.slice(1, -1);
    }
    return part;
  }) ?? [];
}
