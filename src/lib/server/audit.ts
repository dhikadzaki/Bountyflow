import crypto from "node:crypto";

export interface NodeCompletionAuditInput {
  previousHash: string | null;
  runId: string;
  nodeId: string;
  nodeType: string;
  iteration: number;
  status: string;
  input: unknown;
  output: unknown;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  startedAt: number;
  finishedAt: number;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`)
    .join(",")}}`;
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function nodeCompletionHash(input: NodeCompletionAuditInput): string {
  return sha256(
    stableStringify({
      prev: input.previousHash ?? "GENESIS",
      runId: input.runId,
      nodeId: input.nodeId,
      nodeType: input.nodeType,
      iteration: input.iteration,
      status: input.status,
      input: input.input,
      output: input.output,
      stdoutHash: sha256(input.stdout),
      stderrHash: sha256(input.stderr),
      exitCode: input.exitCode,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
    }),
  );
}

export function persistNodeCompletionAudit(
  input: NodeCompletionAuditInput,
  write: (record: { hash: string; previousHash: string | null }) => void,
): string {
  const hash = nodeCompletionHash(input);
  write({ hash, previousHash: input.previousHash });
  return hash;
}
