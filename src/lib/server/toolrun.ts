import { spawn } from "node:child_process";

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

export async function runTool(
  binary: string,
  args: string[],
  options: {
    stdin?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
    env?: Record<string, string>;
    cwd?: string;
  } = {},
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

export async function runShell(
  command: string,
  options: {
    stdin?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
    env?: Record<string, string>;
    cwd?: string;
  } = {},
): Promise<ToolResult> {
  return runTool("/bin/bash", ["-lc", command], options);
}

export async function commandExists(binary: string): Promise<boolean> {
  if (binary.includes("/")) {
    try {
      const { accessSync, constants } = await import("node:fs");
      accessSync(binary, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  const result = await runTool("/usr/bin/env", ["which", binary], {
    timeoutMs: 5000,
  });
  return result.exitCode === 0 && result.stdout.trim().length > 0;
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
