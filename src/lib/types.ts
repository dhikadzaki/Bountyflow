import type { EvidenceCoverage } from "./evidence-coverage";

export type DataType =
  | "any"
  | "target-list"
  | "subdomain-list"
  | "host-list"
  | "url-list"
  | "http-response-list"
  | "signal-candidate-list"
  | "finding-list"
  | "number"
  | "boolean"
  | "json";

export type NodeCategory =
  | "Input & Control"
  | "Reconnaissance"
  | "Web Discovery"
  | "Signal Extraction"
  | "Targeted Detector"
  | "Verification"
  | "Vuln Scanning"
  | "Exploitation"
  | "Custom";

export type RiskLevel = "safe" | "active" | "intrusive" | "exploit";

export type ParamType =
  | "text"
  | "textarea"
  | "number"
  | "select"
  | "boolean"
  | "json";

export interface PortDef {
  id: string;
  label: string;
  type: DataType;
  required?: boolean;
  description?: string;
}

export interface ParamOption {
  label: string;
  value: string;
}

export interface ParamDef {
  key: string;
  label: string;
  type: ParamType;
  default?: unknown;
  placeholder?: string;
  description?: string;
  options?: ParamOption[];
  min?: number;
  max?: number;
  step?: number;
  required?: boolean;
  advanced?: boolean;
}

export interface NodeDefinition {
  type: string;
  label: string;
  category: NodeCategory;
  description: string;
  icon: string;
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamDef[];
  risk: RiskLevel;
  requiresScope: boolean;
  requiresApproval?: boolean;
  runnable?: boolean;
  custom?: boolean;
  exampleOutput?: unknown;
}

export interface FlowNodeData {
  nodeType: string;
  label?: string;
  params: Record<string, unknown>;
  note?: string;
}

export interface FlowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: FlowNodeData;
  width?: number;
  height?: number;
  selected?: boolean;
  measured?: { width?: number; height?: number };
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: string;
  animated?: boolean;
  data?: Record<string, unknown>;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport?: { x: number; y: number; zoom: number };
}

export interface CustomToolRecord {
  id: string;
  name: string;
  description: string;
  category: NodeCategory;
  icon: string;
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamDef[];
  command: string;
  language: "bash" | "python";
  parser: {
    mode: "lines" | "json" | "regex";
    jsonPath?: string;
    regex?: string;
    group?: number;
  };
  createdAt: number;
  updatedAt: number;
}

export interface ScopeConfig {
  allow: string[];
  deny: string[];
}

export interface RunConfig {
  concurrency: number;
  timeoutSec: number;
  passiveOnly: boolean;
  stopOnError: boolean;
}

export interface FlowSummary {
  id: string;
  name: string;
  description: string;
  version: number;
  hash: string;
  createdAt: number;
  updatedAt: number;
  nodeCount?: number;
  lastRunStatus?: string | null;
}

export interface FlowVersion {
  id: string;
  flowId: string;
  version: number;
  graph: FlowGraph;
  hash: string;
  message: string;
  createdAt: number;
}

export type RunStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "completed_with_errors"
  | "failed"
  | "cancelled";

export interface RunSummary {
  id: string;
  flowId: string;
  flowName?: string;
  flowVersion: number;
  target: string;
  scope: ScopeConfig;
  config: RunConfig;
  status: RunStatus;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  parentRunId: string | null;
  runFromNode: string | null;
  findingCount?: number;
  verifiedCount?: number;
}

export interface NodeRunRecord {
  id: string;
  runId: string;
  nodeId: string;
  nodeType: string;
  iteration: number;
  status: "running" | "completed" | "failed" | "awaiting_approval" | "skipped";
  input: unknown;
  output: unknown;
  params: Record<string, unknown>;
  stdout: string | null;
  stderr: string | null;
  exitCode: number | null;
  hash: string | null;
  prevHash: string | null;
  startedAt: number;
  finishedAt: number | null;
  checkpoint: boolean;
}

export type FindingState = "verified" | "review" | "filtered" | "false_positive";

export interface FindingRecord {
  id: string;
  runId: string;
  nodeId: string;
  target: string;
  host: string;
  path: string;
  method: string;
  signalType: string;
  title: string;
  statusCode: number | null;
  baselineDiff: number | null;
  verifierStatus: string;
  score: number;
  scoreBreakdown: Record<string, number>;
  deductiveCoverage: EvidenceCoverage;
  evidence: Record<string, unknown>;
  request: Record<string, unknown>;
  response: Record<string, unknown>;
  state: FindingState;
  createdAt: number;
}

export interface SignalStats {
  signalType: string;
  title: string;
  total: number;
  verified: number;
  review: number;
  filtered: number;
  falsePositive: number;
  precision: number;
}

export interface RunEvent {
  seq: number;
  ts: number;
  level: "info" | "warn" | "error" | "success";
  nodeId: string | null;
  message: string;
  data?: unknown;
}

export interface DiffSummary {
  similarity: number;
  diffPct: number;
  lengthDeltaPct: number;
  headerSimilarity: number;
  baselineStatus: number | null;
  candidateStatus: number | null;
}

export const DATA_TYPES: Record<
  DataType,
  { label: string; color: string; description: string }
> = {
  any: {
    label: "Any",
    color: "#94a3b8",
    description: "Value of any compatible type",
  },
  "target-list": {
    label: "Targets",
    color: "#22d3ee",
    description: "Root domains or base URLs",
  },
  "subdomain-list": {
    label: "Subdomains",
    color: "#4ade80",
    description: "Discovered hostnames",
  },
  "host-list": {
    label: "Hosts",
    color: "#34d399",
    description: "Resolvable hostnames",
  },
  "url-list": {
    label: "URLs",
    color: "#a3e635",
    description: "HTTP(S) endpoints",
  },
  "http-response-list": {
    label: "HTTP Responses",
    color: "#facc15",
    description: "Status, headers and captured bodies",
  },
  "signal-candidate-list": {
    label: "Signal Candidates",
    color: "#fb923c",
    description: "Unverified findings awaiting anti-FP gates",
  },
  "finding-list": {
    label: "Findings",
    color: "#f472b6",
    description: "Scored verification results",
  },
  number: { label: "Number", color: "#60a5fa", description: "Numeric value" },
  boolean: {
    label: "Boolean",
    color: "#c084fc",
    description: "True or false",
  },
  json: {
    label: "JSON",
    color: "#f87171",
    description: "Structured object",
  },
};

const PORT_COMPATIBILITY: Record<DataType, DataType[]> = {
  any: [
    "any",
    "target-list",
    "subdomain-list",
    "host-list",
    "url-list",
    "http-response-list",
    "signal-candidate-list",
    "finding-list",
    "number",
    "boolean",
    "json",
  ],
  "target-list": ["any", "target-list", "host-list", "url-list", "json"],
  "subdomain-list": [
    "any",
    "subdomain-list",
    "host-list",
    "target-list",
    "url-list",
    "json",
  ],
  "host-list": [
    "any",
    "host-list",
    "target-list",
    "subdomain-list",
    "url-list",
    "json",
  ],
  "url-list": [
    "any",
    "url-list",
    "host-list",
    "target-list",
    "subdomain-list",
    "json",
  ],
  "http-response-list": [
    "any",
    "http-response-list",
    "url-list",
    "host-list",
    "signal-candidate-list",
    "json",
  ],
  "signal-candidate-list": [
    "any",
    "signal-candidate-list",
    "finding-list",
    "url-list",
    "json",
  ],
  "finding-list": ["any", "finding-list", "json"],
  number: ["any", "number", "json", "boolean"],
  boolean: ["any", "boolean", "json", "number"],
  json: ["any", "json"],
};

export function canConnect(source: DataType, target: DataType): boolean {
  return PORT_COMPATIBILITY[source]?.includes(target) ?? false;
}

export const CATEGORY_META: Record<
  NodeCategory,
  { color: string; short: string }
> = {
  "Input & Control": { color: "#38bdf8", short: "IO" },
  Reconnaissance: { color: "#34d399", short: "REC" },
  "Web Discovery": { color: "#a3e635", short: "WEB" },
  "Signal Extraction": { color: "#fbbf24", short: "SIG" },
  "Targeted Detector": { color: "#fb923c", short: "DET" },
  Verification: { color: "#f472b6", short: "VER" },
  "Vuln Scanning": { color: "#c084fc", short: "VULN" },
  Exploitation: { color: "#f87171", short: "EXP" },
  Custom: { color: "#94a3b8", short: "CUS" },
};
