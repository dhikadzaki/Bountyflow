import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { TEMPLATE_LIBRARY } from "../templates";
import { assessEvidenceCoverage } from "../evidence-coverage";
import type {
  CustomToolRecord,
  FindingRecord,
  FindingState,
  FlowGraph,
  FlowSummary,
  NodeRunRecord,
  ParamDef,
  PortDef,
  RunConfig,
  RunEvent,
  RunStatus,
  RunSummary,
  ScopeConfig,
  SignalStats,
} from "../types";

export const DATA_DIR =
  process.env.BB_DATA_DIR ?? path.join(process.cwd(), "data");
export const EVIDENCE_DIR = path.join(DATA_DIR, "evidence");

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
}

interface DbGlobal {
  __bbDb?: DatabaseSync;
}
const globalRef = globalThis as unknown as DbGlobal;

export function getDb(): DatabaseSync {
  if (globalRef.__bbDb) return globalRef.__bbDb;
  ensureDirs();
  const db = new DatabaseSync(path.join(DATA_DIR, "app.db"), {
    enableForeignKeyConstraints: true,
    timeout: 5000,
  });
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  migrate(db);
  seedTemplates(db);
  globalRef.__bbDb = db;
  return db;
}

function migrate(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS flows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      current_version INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS flow_versions (
      id TEXT PRIMARY KEY,
      flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      graph_json TEXT NOT NULL,
      hash TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      UNIQUE(flow_id, version)
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      flow_id TEXT NOT NULL,
      flow_version INTEGER NOT NULL,
      flow_name TEXT NOT NULL DEFAULT '',
      target TEXT NOT NULL DEFAULT '',
      scope_json TEXT NOT NULL DEFAULT '{}',
      config_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'queued',
      started_at INTEGER,
      finished_at INTEGER,
      error TEXT,
      parent_run_id TEXT,
      run_from_node TEXT,
      approvals_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS node_runs (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      node_type TEXT NOT NULL,
      iteration INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      input_json TEXT,
      output_json TEXT,
      params_json TEXT,
      stdout TEXT,
      stderr TEXT,
      exit_code INTEGER,
      hash TEXT,
      prev_hash TEXT,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      checkpoint INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_node_runs_run ON node_runs(run_id);

    CREATE TABLE IF NOT EXISTS run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      ts INTEGER NOT NULL,
      level TEXT NOT NULL,
      node_id TEXT,
      message TEXT NOT NULL,
      data_json TEXT,
      UNIQUE(run_id, seq)
    );
    CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, seq);

    CREATE TABLE IF NOT EXISTS findings (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      target TEXT NOT NULL,
      host TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL DEFAULT '',
      method TEXT NOT NULL DEFAULT 'GET',
      signal_type TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      status_code INTEGER,
      baseline_diff REAL,
      verifier_status TEXT NOT NULL DEFAULT '',
      score REAL NOT NULL DEFAULT 0,
      score_breakdown_json TEXT NOT NULL DEFAULT '{}',
      evidence_json TEXT NOT NULL DEFAULT '{}',
      request_json TEXT NOT NULL DEFAULT '{}',
      response_json TEXT NOT NULL DEFAULT '{}',
      state TEXT NOT NULL DEFAULT 'review',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_findings_run ON findings(run_id);
    CREATE INDEX IF NOT EXISTS idx_findings_signal ON findings(signal_type);
    CREATE INDEX IF NOT EXISTS idx_findings_state ON findings(state);

    CREATE TABLE IF NOT EXISTS known_fp_patterns (
      id TEXT PRIMARY KEY,
      signal_type TEXT NOT NULL,
      host TEXT NOT NULL,
      path TEXT NOT NULL DEFAULT '',
      body_hash TEXT,
      note TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fp_lookup ON known_fp_patterns(signal_type, host);

    CREATE TABLE IF NOT EXISTS custom_tools (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Custom',
      icon TEXT NOT NULL DEFAULT 'Wrench',
      inputs_json TEXT NOT NULL,
      outputs_json TEXT NOT NULL,
      params_json TEXT NOT NULL,
      command TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'bash',
      parser_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'General',
      icon TEXT NOT NULL DEFAULT 'Workflow',
      graph_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS artifacts (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      path TEXT NOT NULL,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_artifacts_run ON artifacts(run_id);
  `);
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`)
    .join(",")}}`;
}

export function sha256(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function hashGraph(graph: FlowGraph): string {
  return sha256(stableStringify(graph));
}

export function newId(): string {
  return crypto.randomUUID();
}

export function safeJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

function seedTemplates(db: DatabaseSync) {
  const now = Date.now();
  const stmt = db.prepare(`
    INSERT INTO templates (id, name, description, category, icon, graph_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      description = excluded.description,
      category = excluded.category,
      icon = excluded.icon,
      graph_json = excluded.graph_json
  `);
  for (const template of TEMPLATE_LIBRARY) {
    stmt.run(
      template.id,
      template.name,
      template.description,
      template.category,
      template.icon,
      JSON.stringify(template.graph),
      now,
    );
  }
}

export interface FlowDetail extends FlowSummary {
  graph: FlowGraph;
}

interface FlowRow {
  id: string;
  name: string;
  description: string;
  current_version: number;
  created_at: number;
  updated_at: number;
  graph_json?: string;
  hash?: string;
  node_count?: number;
  last_run_status?: string | null;
}

export function createFlow(input: {
  name: string;
  description?: string;
  graph: FlowGraph;
  message?: string;
}): FlowDetail {
  const db = getDb();
  const now = Date.now();
  const id = newId();
  const versionId = newId();
  const hash = hashGraph(input.graph);
  db.exec("BEGIN");
  try {
    db.prepare(
      `INSERT INTO flows (id, name, description, current_version, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)`,
    ).run(id, input.name, input.description ?? "", now, now);
    db.prepare(
      `INSERT INTO flow_versions (id, flow_id, version, graph_json, hash, message, created_at)
       VALUES (?, ?, 1, ?, ?, ?, ?)`,
    ).run(
      versionId,
      id,
      JSON.stringify(input.graph),
      hash,
      input.message ?? "Initial version",
      now,
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return getFlow(id)!;
}

export function saveFlowVersion(
  flowId: string,
  graph: FlowGraph,
  message = "",
): FlowDetail {
  const db = getDb();
  const flow = db
    .prepare(`SELECT * FROM flows WHERE id = ?`)
    .get(flowId) as FlowRow | undefined;
  if (!flow) throw new Error("Flow not found");
  const now = Date.now();
  const nextVersion = flow.current_version + 1;
  const hash = hashGraph(graph);
  db.exec("BEGIN");
  try {
    db.prepare(
      `INSERT INTO flow_versions (id, flow_id, version, graph_json, hash, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(newId(), flowId, nextVersion, JSON.stringify(graph), hash, message, now);
    db.prepare(
      `UPDATE flows SET current_version = ?, updated_at = ? WHERE id = ?`,
    ).run(nextVersion, now, flowId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return getFlow(flowId)!;
}

export function renameFlow(flowId: string, name: string, description?: string) {
  const db = getDb();
  db.prepare(
    `UPDATE flows SET name = ?, description = COALESCE(?, description), updated_at = ? WHERE id = ?`,
  ).run(name, description ?? null, Date.now(), flowId);
}

export function getFlow(flowId: string): FlowDetail | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT f.*, v.graph_json, v.hash,
        (SELECT status FROM runs r WHERE r.flow_id = f.id ORDER BY created_at DESC LIMIT 1) AS last_run_status
       FROM flows f
       JOIN flow_versions v ON v.flow_id = f.id AND v.version = f.current_version
       WHERE f.id = ?`,
    )
    .get(flowId) as FlowRow | undefined;
  if (!row) return null;
  const graph = safeJson<FlowGraph>(row.graph_json, { nodes: [], edges: [] });
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    version: row.current_version,
    hash: row.hash ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    nodeCount: graph.nodes.length,
    lastRunStatus: row.last_run_status ?? null,
    graph,
  };
}

export function getFlowVersion(
  flowId: string,
  version: number,
): { graph: FlowGraph; hash: string; createdAt: number } | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT graph_json, hash, created_at FROM flow_versions WHERE flow_id = ? AND version = ?`,
    )
    .get(flowId, version) as
    | { graph_json: string; hash: string; created_at: number }
    | undefined;
  if (!row) return null;
  return {
    graph: safeJson<FlowGraph>(row.graph_json, { nodes: [], edges: [] }),
    hash: row.hash,
    createdAt: row.created_at,
  };
}

export function listFlows(): FlowSummary[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT f.*, v.hash,
        (SELECT status FROM runs r WHERE r.flow_id = f.id ORDER BY created_at DESC LIMIT 1) AS last_run_status
       FROM flows f
       JOIN flow_versions v ON v.flow_id = f.id AND v.version = f.current_version
       ORDER BY f.updated_at DESC`,
    )
    .all() as unknown as FlowRow[];
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    version: row.current_version,
    hash: row.hash ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastRunStatus: row.last_run_status ?? null,
  }));
}

export function deleteFlow(flowId: string) {
  const db = getDb();
  db.prepare(`DELETE FROM flows WHERE id = ?`).run(flowId);
}

interface RunRow {
  id: string;
  flow_id: string;
  flow_version: number;
  flow_name: string;
  target: string;
  scope_json: string;
  config_json: string;
  status: string;
  started_at: number | null;
  finished_at: number | null;
  error: string | null;
  parent_run_id: string | null;
  run_from_node: string | null;
  approvals_json: string;
  created_at: number;
  finding_count?: number;
  verified_count?: number;
}

function mapRun(row: RunRow): RunSummary {
  return {
    id: row.id,
    flowId: row.flow_id,
    flowVersion: row.flow_version,
    flowName: row.flow_name,
    target: row.target,
    scope: safeJson<ScopeConfig>(row.scope_json, { allow: [], deny: [] }),
    config: safeJson<RunConfig>(row.config_json, {
      concurrency: 4,
      timeoutSec: 30,
      passiveOnly: false,
      stopOnError: false,
    }),
    status: row.status as RunStatus,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    error: row.error,
    parentRunId: row.parent_run_id,
    runFromNode: row.run_from_node,
    findingCount: row.finding_count ?? 0,
    verifiedCount: row.verified_count ?? 0,
  };
}

export function createRun(input: {
  flowId: string;
  flowVersion: number;
  flowName: string;
  target: string;
  scope: ScopeConfig;
  config: RunConfig;
  parentRunId?: string | null;
  runFromNode?: string | null;
}): RunSummary {
  const db = getDb();
  const id = newId();
  const now = Date.now();
  db.prepare(
    `INSERT INTO runs (id, flow_id, flow_version, flow_name, target, scope_json, config_json, status, parent_run_id, run_from_node, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
  ).run(
    id,
    input.flowId,
    input.flowVersion,
    input.flowName,
    input.target,
    JSON.stringify(input.scope),
    JSON.stringify(input.config),
    input.parentRunId ?? null,
    input.runFromNode ?? null,
    now,
  );
  return getRun(id)!;
}

export function getRun(runId: string): RunSummary | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT r.*,
        (SELECT COUNT(*) FROM findings f WHERE f.run_id = r.id) AS finding_count,
        (SELECT COUNT(*) FROM findings f WHERE f.run_id = r.id AND f.state = 'verified') AS verified_count
       FROM runs r WHERE r.id = ?`,
    )
    .get(runId) as RunRow | undefined;
  return row ? mapRun(row) : null;
}

export function listRuns(flowId?: string, limit = 30): RunSummary[] {
  const db = getDb();
  const rows = flowId
    ? (db
        .prepare(
          `SELECT r.*,
            (SELECT COUNT(*) FROM findings f WHERE f.run_id = r.id) AS finding_count,
            (SELECT COUNT(*) FROM findings f WHERE f.run_id = r.id AND f.state = 'verified') AS verified_count
           FROM runs r WHERE r.flow_id = ? ORDER BY r.created_at DESC LIMIT ?`,
        )
        .all(flowId, limit) as unknown as RunRow[])
    : (db
        .prepare(
          `SELECT r.*,
            (SELECT COUNT(*) FROM findings f WHERE f.run_id = r.id) AS finding_count,
            (SELECT COUNT(*) FROM findings f WHERE f.run_id = r.id AND f.state = 'verified') AS verified_count
           FROM runs r ORDER BY r.created_at DESC LIMIT ?`,
        )
        .all(limit) as unknown as RunRow[]);
  return rows.map(mapRun);
}

export function updateRun(
  runId: string,
  fields: Partial<{
    status: RunStatus;
    startedAt: number | null;
    finishedAt: number | null;
    error: string | null;
  }>,
) {
  const db = getDb();
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (fields.status !== undefined) {
    sets.push("status = ?");
    values.push(fields.status);
  }
  if (fields.startedAt !== undefined) {
    sets.push("started_at = ?");
    values.push(fields.startedAt);
  }
  if (fields.finishedAt !== undefined) {
    sets.push("finished_at = ?");
    values.push(fields.finishedAt);
  }
  if (fields.error !== undefined) {
    sets.push("error = ?");
    values.push(fields.error);
  }
  if (sets.length === 0) return;
  values.push(runId);
  db.prepare(`UPDATE runs SET ${sets.join(", ")} WHERE id = ?`).run(...values);
}

export function getRunApprovals(runId: string): Record<string, string> {
  const db = getDb();
  const row = db
    .prepare(`SELECT approvals_json FROM runs WHERE id = ?`)
    .get(runId) as { approvals_json: string } | undefined;
  return safeJson<Record<string, string>>(row?.approvals_json, {});
}

export function setRunApproval(
  runId: string,
  nodeId: string,
  decision: "approved" | "rejected",
  note = "",
) {
  const approvals = getRunApprovals(runId);
  approvals[nodeId] = note ? `${decision}:${note}` : decision;
  const db = getDb();
  db.prepare(`UPDATE runs SET approvals_json = ? WHERE id = ?`).run(
    JSON.stringify(approvals),
    runId,
  );
  return approvals;
}

interface NodeRunRow {
  id: string;
  run_id: string;
  node_id: string;
  node_type: string;
  iteration: number;
  status: string;
  input_json: string | null;
  output_json: string | null;
  params_json: string | null;
  stdout: string | null;
  stderr: string | null;
  exit_code: number | null;
  hash: string | null;
  prev_hash: string | null;
  started_at: number;
  finished_at: number | null;
  checkpoint: number;
}

function mapNodeRun(row: NodeRunRow): NodeRunRecord {
  return {
    id: row.id,
    runId: row.run_id,
    nodeId: row.node_id,
    nodeType: row.node_type,
    iteration: row.iteration,
    status: row.status as NodeRunRecord["status"],
    input: safeJson(row.input_json, null),
    output: safeJson(row.output_json, null),
    params: safeJson<Record<string, unknown>>(row.params_json, {}),
    stdout: row.stdout,
    stderr: row.stderr,
    exitCode: row.exit_code,
    hash: row.hash,
    prevHash: row.prev_hash,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    checkpoint: row.checkpoint === 1,
  };
}

export function startNodeRun(input: {
  runId: string;
  nodeId: string;
  nodeType: string;
  iteration?: number;
  input: unknown;
  params: Record<string, unknown>;
}): NodeRunRecord {
  const db = getDb();
  const id = newId();
  const now = Date.now();
  db.prepare(
    `INSERT INTO node_runs (id, run_id, node_id, node_type, iteration, status, input_json, params_json, started_at)
     VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)`,
  ).run(
    id,
    input.runId,
    input.nodeId,
    input.nodeType,
    input.iteration ?? 0,
    JSON.stringify(input.input ?? null),
    JSON.stringify(input.params ?? {}),
    now,
  );
  return getNodeRun(id)!;
}

export function getNodeRun(nodeRunId: string): NodeRunRecord | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM node_runs WHERE id = ?`)
    .get(nodeRunId) as NodeRunRow | undefined;
  return row ? mapNodeRun(row) : null;
}

export function getAwaitingNodeRun(
  runId: string,
  nodeId: string,
): NodeRunRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT * FROM node_runs WHERE run_id = ? AND node_id = ? AND status = 'awaiting_approval'
       ORDER BY started_at DESC, rowid DESC LIMIT 1`,
    )
    .get(runId, nodeId) as NodeRunRow | undefined;
  return row ? mapNodeRun(row) : null;
}

export function deleteNodeRun(nodeRunId: string) {
  const db = getDb();
  db.prepare(`DELETE FROM node_runs WHERE id = ?`).run(nodeRunId);
}

export function completeNodeRun(
  nodeRunId: string,
  input: {
    status: NodeRunRecord["status"];
    output?: unknown;
    stdout?: string | null;
    stderr?: string | null;
    exitCode?: number | null;
    hash?: string | null;
    prevHash?: string | null;
    checkpoint?: boolean;
    finishedAt?: number;
  },
) {
  const db = getDb();
  db.prepare(
    `UPDATE node_runs SET status = ?, output_json = ?, stdout = ?, stderr = ?, exit_code = ?,
      hash = COALESCE(?, hash), prev_hash = COALESCE(?, prev_hash), checkpoint = ?, finished_at = ?
     WHERE id = ?`,
  ).run(
    input.status,
    input.output === undefined ? null : JSON.stringify(input.output),
    input.stdout ?? null,
    input.stderr ?? null,
    input.exitCode ?? null,
    input.hash ?? null,
    input.prevHash ?? null,
    input.checkpoint ? 1 : 0,
    input.finishedAt ?? Date.now(),
    nodeRunId,
  );
}

export function lastNodeHash(runId: string): string | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT hash FROM node_runs WHERE run_id = ? AND hash IS NOT NULL ORDER BY finished_at DESC, rowid DESC LIMIT 1`,
    )
    .get(runId) as { hash: string } | undefined;
  return row?.hash ?? null;
}

export function getNodeRuns(
  runId: string,
  options: { latestOnly?: boolean } = {},
): NodeRunRecord[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM node_runs WHERE run_id = ? ORDER BY started_at ASC, rowid ASC`)
    .all(runId) as unknown as NodeRunRow[];
  const mapped = rows.map(mapNodeRun);
  if (!options.latestOnly) return mapped;
  return mapped;
}

export function getCompletedOutputs(runId: string): Record<string, unknown> {
  const runs = getNodeRuns(runId);
  const outputs: Record<string, unknown> = {};
  for (const run of runs) {
    if (run.status === "completed" && run.iteration === 0) {
      const output = run.output as Record<string, unknown> | null;
      if (output && typeof output === "object") {
        for (const [port, value] of Object.entries(output)) {
          if (outputs[port] === undefined) outputs[port] = value;
        }
      }
      outputs[`node:${run.nodeId}`] = output;
    }
  }
  return outputs;
}

export function addRunEvent(
  runId: string,
  level: RunEvent["level"],
  message: string,
  nodeId: string | null = null,
  data?: unknown,
): RunEvent {
  const db = getDb();
  const row = db
    .prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM run_events WHERE run_id = ?`)
    .get(runId) as { seq: number };
  const seq = row.seq + 1;
  const ts = Date.now();
  db.prepare(
    `INSERT INTO run_events (run_id, seq, ts, level, node_id, message, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    runId,
    seq,
    ts,
    level,
    nodeId,
    message,
    data === undefined ? null : JSON.stringify(data),
  );
  return { seq, ts, level, nodeId, message, data };
}

export function getRunEvents(runId: string, after = 0, limit = 500): RunEvent[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM run_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`,
    )
    .all(runId, after, limit) as unknown as {
    seq: number;
    ts: number;
    level: RunEvent["level"];
    node_id: string | null;
    message: string;
    data_json: string | null;
  }[];
  return rows.map((row) => ({
    seq: row.seq,
    ts: row.ts,
    level: row.level,
    nodeId: row.node_id,
    message: row.message,
    data: row.data_json ? safeJson(row.data_json, null) : undefined,
  }));
}

interface FindingRow {
  id: string;
  run_id: string;
  node_id: string;
  target: string;
  host: string;
  path: string;
  method: string;
  signal_type: string;
  title: string;
  status_code: number | null;
  baseline_diff: number | null;
  verifier_status: string;
  score: number;
  score_breakdown_json: string;
  evidence_json: string;
  request_json: string;
  response_json: string;
  state: string;
  created_at: number;
}

function mapFinding(row: FindingRow): FindingRecord {
  const finding: Omit<FindingRecord, "deductiveCoverage"> = {
    id: row.id,
    runId: row.run_id,
    nodeId: row.node_id,
    target: row.target,
    host: row.host,
    path: row.path,
    method: row.method,
    signalType: row.signal_type,
    title: row.title,
    statusCode: row.status_code,
    baselineDiff: row.baseline_diff,
    verifierStatus: row.verifier_status,
    score: row.score,
    scoreBreakdown: safeJson<Record<string, number>>(
      row.score_breakdown_json,
      {},
    ),
    evidence: safeJson<Record<string, unknown>>(row.evidence_json, {}),
    request: safeJson<Record<string, unknown>>(row.request_json, {}),
    response: safeJson<Record<string, unknown>>(row.response_json, {}),
    state: row.state as FindingState,
    createdAt: row.created_at,
  };
  return { ...finding, deductiveCoverage: assessEvidenceCoverage(finding) };
}

export function createFinding(input: {
  runId: string;
  nodeId: string;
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
  state: FindingState;
}): FindingRecord {
  const db = getDb();
  const id = newId();
  db.prepare(
    `INSERT INTO findings (id, run_id, node_id, target, host, path, method, signal_type, title, status_code, baseline_diff, verifier_status, score, score_breakdown_json, evidence_json, request_json, response_json, state, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.runId,
    input.nodeId,
    input.target,
    input.host,
    input.path,
    input.method ?? "GET",
    input.signalType,
    input.title,
    input.statusCode,
    input.baselineDiff,
    input.verifierStatus,
    input.score,
    JSON.stringify(input.scoreBreakdown),
    JSON.stringify(input.evidence),
    JSON.stringify(input.request),
    JSON.stringify(input.response),
    input.state,
    Date.now(),
  );
  return getFinding(id)!;
}

export function getFinding(findingId: string): FindingRecord | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM findings WHERE id = ?`)
    .get(findingId) as FindingRow | undefined;
  return row ? mapFinding(row) : null;
}

export function listFindings(options: {
  runId?: string;
  state?: string;
  signalType?: string;
  query?: string;
  limit?: number;
  offset?: number;
} = {}): { items: FindingRecord[]; total: number } {
  const db = getDb();
  const clauses: string[] = [];
  const values: (string | number)[] = [];
  if (options.runId) {
    clauses.push("run_id = ?");
    values.push(options.runId);
  }
  if (options.state) {
    clauses.push("state = ?");
    values.push(options.state);
  }
  if (options.signalType) {
    clauses.push("signal_type = ?");
    values.push(options.signalType);
  }
  if (options.query) {
    clauses.push("(target LIKE ? OR title LIKE ? OR verifier_status LIKE ?)");
    const q = `%${options.query}%`;
    values.push(q, q, q);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM findings ${where}`)
      .get(...values) as { count: number }
  ).count;
  const limit = Math.min(options.limit ?? 100, 500);
  const offset = options.offset ?? 0;
  const rows = db
    .prepare(
      `SELECT * FROM findings ${where} ORDER BY
        CASE state WHEN 'verified' THEN 0 WHEN 'review' THEN 1 WHEN 'filtered' THEN 2 ELSE 3 END,
        score DESC, created_at DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...values, limit, offset) as unknown as FindingRow[];
  return { items: rows.map(mapFinding), total };
}

export function markFindingFalsePositive(
  findingId: string,
  note = "",
): FindingRecord | null {
  const db = getDb();
  const finding = getFinding(findingId);
  if (!finding) return null;
  db.prepare(`UPDATE findings SET state = 'false_positive' WHERE id = ?`).run(
    findingId,
  );
  db.prepare(
    `INSERT INTO known_fp_patterns (id, signal_type, host, path, body_hash, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId(),
    finding.signalType,
    finding.host,
    finding.path,
    typeof finding.evidence.bodyHash === "string"
      ? finding.evidence.bodyHash
      : null,
    note,
    Date.now(),
  );
  return getFinding(findingId);
}

export function findKnownFp(input: {
  signalType: string;
  host: string;
  path: string;
}): { id: string; path: string } | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, path FROM known_fp_patterns
       WHERE signal_type = ? AND host = ? AND (path = '' OR path = ?)
       LIMIT 1`,
    )
    .get(input.signalType, input.host, input.path) as
    | { id: string; path: string }
    | undefined;
  return row ?? null;
}

export function getSignalStats(): SignalStats[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT signal_type,
        COUNT(*) AS total,
        SUM(CASE WHEN state = 'verified' THEN 1 ELSE 0 END) AS verified,
        SUM(CASE WHEN state = 'review' THEN 1 ELSE 0 END) AS review,
        SUM(CASE WHEN state = 'filtered' THEN 1 ELSE 0 END) AS filtered,
        SUM(CASE WHEN state = 'false_positive' THEN 1 ELSE 0 END) AS false_positive
       FROM findings GROUP BY signal_type ORDER BY total DESC`,
    )
    .all() as unknown as {
    signal_type: string;
    total: number;
    verified: number;
    review: number;
    filtered: number;
    false_positive: number;
  }[];
  return rows.map((row) => ({
    signalType: row.signal_type,
    title: row.signal_type,
    total: row.total,
    verified: row.verified ?? 0,
    review: row.review ?? 0,
    filtered: row.filtered ?? 0,
    falsePositive: row.false_positive ?? 0,
    precision: row.total ? (row.verified ?? 0) / row.total : 0,
  }));
}

export function listTemplates() {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM templates ORDER BY name ASC`)
    .all() as unknown as {
    id: string;
    name: string;
    description: string;
    category: string;
    icon: string;
    graph_json: string;
    created_at: number;
  }[];
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    icon: row.icon,
    graph: safeJson<FlowGraph>(row.graph_json, { nodes: [], edges: [] }),
    createdAt: row.created_at,
  }));
}

export function getTemplate(templateId: string) {
  return listTemplates().find((template) => template.id === templateId) ?? null;
}

export function listCustomTools(): CustomToolRecord[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM custom_tools ORDER BY name ASC`)
    .all() as unknown as {
    id: string;
    name: string;
    description: string;
    category: string;
    icon: string;
    inputs_json: string;
    outputs_json: string;
    params_json: string;
    command: string;
    language: "bash" | "python";
    parser_json: string;
    created_at: number;
    updated_at: number;
  }[];
  return rows.map(mapCustomTool);
}

function mapCustomTool(row: {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  inputs_json: string;
  outputs_json: string;
  params_json: string;
  command: string;
  language: "bash" | "python";
  parser_json: string;
  created_at: number;
  updated_at: number;
}): CustomToolRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category as CustomToolRecord["category"],
    icon: row.icon,
    inputs: safeJson<PortDef[]>(row.inputs_json, []),
    outputs: safeJson<PortDef[]>(row.outputs_json, []),
    params: safeJson<ParamDef[]>(row.params_json, []),
    command: row.command,
    language: row.language,
    parser: safeJson<CustomToolRecord["parser"]>(row.parser_json, {
      mode: "lines",
    }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function upsertCustomTool(input: {
  id?: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamDef[];
  command: string;
  language: "bash" | "python";
  parser: CustomToolRecord["parser"];
}): CustomToolRecord {
  const db = getDb();
  const now = Date.now();
  if (input.id) {
    db.prepare(
      `UPDATE custom_tools SET name=?, description=?, category=?, icon=?, inputs_json=?, outputs_json=?, params_json=?, command=?, language=?, parser_json=?, updated_at=? WHERE id=?`,
    ).run(
      input.name,
      input.description,
      input.category,
      input.icon,
      JSON.stringify(input.inputs),
      JSON.stringify(input.outputs),
      JSON.stringify(input.params),
      input.command,
      input.language,
      JSON.stringify(input.parser),
      now,
      input.id,
    );
    return listCustomTools().find((tool) => tool.id === input.id)!;
  }
  const id = `custom-${newId().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO custom_tools (id, name, description, category, icon, inputs_json, outputs_json, params_json, command, language, parser_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name,
    input.description,
    input.category,
    input.icon,
    JSON.stringify(input.inputs),
    JSON.stringify(input.outputs),
    JSON.stringify(input.params),
    input.command,
    input.language,
    JSON.stringify(input.parser),
    now,
    now,
  );
  return listCustomTools().find((tool) => tool.id === id)!;
}

export function deleteCustomTool(id: string) {
  getDb().prepare(`DELETE FROM custom_tools WHERE id = ?`).run(id);
}

export function addArtifact(input: {
  runId: string;
  nodeId: string;
  kind: string;
  path: string;
  meta?: Record<string, unknown>;
}) {
  getDb()
    .prepare(
      `INSERT INTO artifacts (id, run_id, node_id, kind, path, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      newId(),
      input.runId,
      input.nodeId,
      input.kind,
      input.path,
      JSON.stringify(input.meta ?? {}),
      Date.now(),
    );
}

export function listArtifacts(runId: string) {
  const rows = getDb()
    .prepare(`SELECT * FROM artifacts WHERE run_id = ? ORDER BY created_at ASC`)
    .all(runId) as unknown as {
    id: string;
    run_id: string;
    node_id: string;
    kind: string;
    path: string;
    meta_json: string;
    created_at: number;
  }[];
  return rows.map((row) => ({
    id: row.id,
    runId: row.run_id,
    nodeId: row.node_id,
    kind: row.kind,
    path: row.path,
    meta: safeJson<Record<string, unknown>>(row.meta_json, {}),
    createdAt: row.created_at,
  }));
}

export function deleteRun(runId: string) {
  const db = getDb();
  db.prepare(`DELETE FROM node_runs WHERE run_id = ?`).run(runId);
  db.prepare(`DELETE FROM run_events WHERE run_id = ?`).run(runId);
  db.prepare(`DELETE FROM findings WHERE run_id = ?`).run(runId);
  db.prepare(`DELETE FROM artifacts WHERE run_id = ?`).run(runId);
  db.prepare(`DELETE FROM runs WHERE id = ?`).run(runId);
}
