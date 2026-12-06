import type {
  FindingRecord,
  FlowNode,
  NodeDefinition,
  RunConfig,
  RunEvent,
  RunSummary,
} from "../types";
import type { ScopeGuard } from "../scope";
import type { HttpCapture } from "./http";
import type { ToolResult } from "./toolrun";

export interface FindingInput {
  target: string;
  host: string;
  path: string;
  method?: string;
  signalType: string;
  title: string;
  statusCode: number | null;
  baselineDiff: number | null;
  verifierStatus: string;
  score: number;
  scoreBreakdown: Record<string, number>;
  evidence: Record<string, unknown>;
  request: Record<string, unknown>;
  response: Record<string, unknown>;
  state: "verified" | "review" | "filtered" | "false_positive";
}

export interface ExecContext {
  run: RunSummary;
  node: FlowNode;
  definition: NodeDefinition;
  params: Record<string, unknown>;
  inputs: Record<string, unknown[]>;
  scope: ScopeGuard;
  signal: AbortSignal;
  iteration: number;
  config: RunConfig;
  log: (
    message: string,
    level?: RunEvent["level"],
    data?: unknown,
  ) => void;
  fetchUrl: (
    url: string,
    options?: Parameters<typeof import("./http").safeFetch>[2],
  ) => Promise<HttpCapture>;
  saveEvidence: (name: string, content: string) => Promise<string>;
  saveFinding: (finding: FindingInput) => FindingRecord;
  isKnownFp: (input: {
    signalType: string;
    host: string;
    path: string;
  }) => boolean;
  runTool: (
    binary: string,
    args: string[],
    options?: {
      stdin?: string;
      timeoutMs?: number;
      cwd?: string;
      env?: Record<string, string>;
    },
  ) => Promise<ToolResult>;
  runShell: (
    command: string,
    options?: {
      stdin?: string;
      timeoutMs?: number;
      cwd?: string;
    },
  ) => Promise<ToolResult>;
  toolLogs: () => {
    stdout: string;
    stderr: string;
    exitCode: number | null;
  };
}

export type NodeExecutor = (
  ctx: ExecContext,
) => Promise<Record<string, unknown>>;
