import {
  coerceForPort,
  flatten,
  getLoopPlan,
  incoming,
  nodeById,
  validateGraph,
} from "../graph";
import { parseScopeLines, ScopeGuard, ScopeViolation } from "../scope";
import { BUILTIN_MAP } from "../catalog";
import type {
  CustomToolRecord,
  FlowGraph,
  FlowNode,
  NodeDefinition,
  RunEvent,
  RunSummary,
  ScopeConfig,
} from "../types";
import {
  addRunEvent,
  completeNodeRun,
  createFinding,
  deleteNodeRun,
  findKnownFp,
  getFlowVersion,
  getAwaitingNodeRun,
  getNodeRuns,
  getRun,
  getRunApprovals,
  lastNodeHash,
  listCustomTools,
  startNodeRun,
  updateRun,
} from "./db";
import type { FindingInput, ExecContext } from "./exec-types";
import { getExecutor } from "./executors";
import { safeFetch, saveEvidence } from "./http";
import { egressNetwork, preflightDocker, runShell, runTool, shellQuote, toolImage } from "./toolrun";
import { maskSecret } from "./native";
import { requiresContainerRuntime } from "./runtime-policy";
import {
  nodeCompletionHash,
  persistNodeCompletionAudit,
} from "./audit";
import {
  proxyToolArguments,
  startEgressProxy,
  type EgressSession,
} from "./egress-proxy";

const CONTROLLERS = new Map<string, AbortController>();
const EGRESS_SESSIONS = new Map<string, EgressSession>();
const RAW_EGRESS_TOOLS = new Set(["dnsx", "nmap"]);

type NodeStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped"
  | "awaiting_approval";

export interface StartEngineOptions {
  resume?: boolean;
  memoizedRunId?: string;
  runFromNode?: string;
}

async function verifyEgressGateway(
  session: EgressSession,
  network: string,
): Promise<void> {
  const url = new URL(session.proxyUrl);
  const probe = await runTool(
    "curl",
    [
      "--silent", "--output", "/dev/null", "--write-out", "%{http_code}",
      "--max-time", "5", `http://${url.host}/`,
    ],
    { network, timeoutMs: 15_000 },
  );
  if (probe.exitCode !== 0 || probe.stdout.trim() !== "407") {
    throw new Error(
      "Egress gateway is not reachable from the isolated Docker network; the host firewall must allow the proxy port range",
    );
  }
}

export function isRunActive(runId: string): boolean {
  return CONTROLLERS.has(runId);
}

export function cancelRun(runId: string) {
  const controller = CONTROLLERS.get(runId);
  if (controller) controller.abort(new Error("Run cancelled by user"));
}

export async function startEngine(
  runId: string,
  options: StartEngineOptions = {},
): Promise<void> {
  if (CONTROLLERS.has(runId)) return;
  const controller = new AbortController();
  CONTROLLERS.set(runId, controller);
  try {
    await runEngine(runId, options, controller.signal);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addRunEvent(runId, "error", `Engine crashed: ${message}`);
    updateRun(runId, {
      status: "failed",
      finishedAt: Date.now(),
      error: message,
    });
  } finally {
    const egress = EGRESS_SESSIONS.get(runId);
    if (egress) {
      try {
        await egress.close();
        addRunEvent(runId, "info", "Per-run egress gateway stopped.", null, {
          policyId: egress.policyId,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        addRunEvent(runId, "error", `Egress gateway cleanup failed: ${message}`);
        updateRun(runId, {
          status: "failed",
          finishedAt: Date.now(),
          error: `Egress gateway cleanup failed: ${message}`,
        });
      } finally {
        EGRESS_SESSIONS.delete(runId);
      }
    }
    CONTROLLERS.delete(runId);
  }
}

interface EngineState {
  run: RunSummary;
  graph: FlowGraph;
  definitions: Map<string, NodeDefinition>;
  customTools: Map<string, CustomToolRecord>;
  scope: ScopeGuard;
  egress: EgressSession | null;
  signal: AbortSignal;
  status: Map<string, NodeStatus>;
  outputs: Map<string, Record<string, unknown>>;
  paused: boolean;
  cancelled: boolean;
  failedNodes: number;
  completedNodes: number;
  skippedNodes: number;
  loopBodies: Set<string>;
  loopEnds: Set<string>;
}

function makeDefinitionResolver(definitions: Map<string, NodeDefinition>) {
  return (type: string) => definitions.get(type);
}

function customToolDefinition(tool: CustomToolRecord): NodeDefinition {
  return {
    type: tool.id,
    label: tool.name,
    category: "Custom",
    description: tool.description,
    icon: tool.icon,
    inputs: tool.inputs,
    outputs: tool.outputs,
    params: tool.params,
    risk: "active",
    requiresScope: true,
    runnable: true,
    custom: true,
  };
}

function trimString(value: string, cap: number): string {
  if (value.length <= cap) return value;
  return `${value.slice(0, cap)}…[truncated ${value.length - cap} chars]`;
}

function trimForStorage(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[max-depth]";
  if (typeof value === "string") return trimString(value, 20_000);
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 2000).map((item) => trimForStorage(item, depth + 1));
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (key === "body" && typeof item === "string") {
        result[key] = trimString(item, 25_000);
      } else if (key === "secretValue" && typeof item === "string") {
        result[key] = maskSecret(item);
      } else {
        result[key] = trimForStorage(item, depth + 1);
      }
    }
    return result;
  }
  return null;
}

function deriveScope(
  graph: FlowGraph,
  definitions: Map<string, NodeDefinition>,
): ScopeConfig {
  const allow: string[] = [];
  const deny: string[] = [];
  for (const node of graph.nodes) {
    const definition = definitions.get(node.data?.nodeType);
    if (!definition) continue;
    if (node.data.nodeType === "scope-guard") {
      allow.push(...parseScopeLines(String(node.data.params.allow ?? "")));
      deny.push(...parseScopeLines(String(node.data.params.deny ?? "")));
    }
  }
  return { allow: [...new Set(allow)], deny: [...new Set(deny)] };
}

export function buildDefinitions(): Map<string, NodeDefinition> {
  const definitions = new Map<string, NodeDefinition>([
    ...BUILTIN_MAP.entries(),
  ]);
  for (const tool of listCustomTools()) {
    definitions.set(tool.id, customToolDefinition(tool));
  }
  return definitions;
}

export function buildScopeForGraph(graph: FlowGraph): {
  scope: ScopeConfig;
  definitions: Map<string, NodeDefinition>;
} {
  const definitions = buildDefinitions();
  return { scope: deriveScope(graph, definitions), definitions };
}

async function runEngine(
  runId: string,
  options: StartEngineOptions,
  signal: AbortSignal,
): Promise<void> {
  const run = getRun(runId);
  if (!run) return;
  const version = getFlowVersion(run.flowId, run.flowVersion);
  if (!version) {
    updateRun(runId, {
      status: "failed",
      error: `Flow version ${run.flowVersion} not found`,
      finishedAt: Date.now(),
    });
    return;
  }
  const graph = version.graph;
  const customTools = new Map(listCustomTools().map((tool) => [tool.id, tool]));
  const definitions = new Map<string, NodeDefinition>(
    [...BUILTIN_MAP.entries()],
  );
  for (const tool of customTools.values()) {
    definitions.set(tool.id, customToolDefinition(tool));
  }
  const resolve = makeDefinitionResolver(definitions);

  const validation = validateGraph(graph, resolve);
  if (!validation.ok) {
    updateRun(runId, {
      status: "failed",
      error: `Invalid graph: ${validation.errors.join("; ")}`,
      startedAt: run.startedAt ?? Date.now(),
      finishedAt: Date.now(),
    });
    addRunEvent(runId, "error", `Invalid graph: ${validation.errors.join("; ")}`);
    return;
  }

  const scope = new ScopeGuard(run.scope.allow, run.scope.deny);
  const hasNetwork = graph.nodes.some(
    (node) => resolve(node.data.nodeType)?.requiresScope,
  );
  if (hasNetwork && scope.allow.length === 0) {
    updateRun(runId, {
      status: "failed",
      error: "Scope allowlist is empty. No network node may run without scope.",
      startedAt: run.startedAt ?? Date.now(),
      finishedAt: Date.now(),
    });
    addRunEvent(runId, "error", "Aborted: scope allowlist is empty.");
    return;
  }

  const requiresContainer = requiresContainerRuntime(graph, definitions);
  if (requiresContainer) {
    try {
      const runtime = await preflightDocker(undefined, { requireNetwork: hasNetwork });
      addRunEvent(runId, "success", `Docker runtime ready: ${runtime.serverVersion ?? "daemon available"}`, null, {
        image: runtime.image,
        network: runtime.network,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateRun(runId, {
        status: "failed",
        error: message,
        startedAt: run.startedAt ?? Date.now(),
        finishedAt: Date.now(),
      });
      addRunEvent(runId, "error", `Aborted: ${message}`);
      return;
    }
  }

  let egress: EgressSession | null = null;
  if (requiresContainer && hasNetwork) {
    try {
      egress = await startEgressProxy(scope);
      await verifyEgressGateway(egress, egressNetwork());
      EGRESS_SESSIONS.set(runId, egress);
      addRunEvent(runId, "success", "Per-run egress gateway ready.", null, {
        policyId: egress.policyId,
        scopePatterns: scope.allow.length,
      });
    } catch (error) {
      await egress?.close().catch(() => undefined);
      egress = null;
      const message = error instanceof Error ? error.message : String(error);
      updateRun(runId, {
        status: "failed",
        error: `Egress gateway startup failed: ${message}`,
        startedAt: run.startedAt ?? Date.now(),
        finishedAt: Date.now(),
      });
      addRunEvent(runId, "error", `Aborted: egress gateway startup failed (${message})`);
      return;
    }
  }

  const state: EngineState = {
    run,
    graph,
    definitions,
    customTools,
    scope,
    egress,
    signal,
    status: new Map(),
    outputs: new Map(),
    paused: false,
    cancelled: false,
    failedNodes: 0,
    completedNodes: 0,
    skippedNodes: 0,
    loopBodies: new Set(),
    loopEnds: new Set(),
  };

  for (const node of graph.nodes) state.status.set(node.id, "pending");
  for (const node of graph.nodes) {
    if (node.data.nodeType !== "loop") continue;
    const plan = getLoopPlan(graph, node.id);
    if (plan) {
      plan.body.forEach((id) => state.loopBodies.add(id));
      state.loopEnds.add(plan.endId);
    }
  }

  updateRun(runId, {
    status: "running",
    startedAt: run.startedAt ?? Date.now(),
    finishedAt: null,
    error: null,
  });
  addRunEvent(
    runId,
    "info",
    `Run started · flow v${run.flowVersion} · concurrency ${run.config.concurrency} · ${scope.allow.length} scope pattern(s)`,
  );

  restoreCheckpoints(state);

  const targetNodeId = options.runFromNode ?? run.runFromNode ?? null;
  const active = new Set<string>();
  for (const node of graph.nodes) {
    if (state.loopBodies.has(node.id) || state.loopEnds.has(node.id)) continue;
    active.add(node.id);
  }
  if (targetNodeId && options.memoizedRunId) {
    memoizeFromParent(state, options.memoizedRunId, targetNodeId, active);
  }

  let pending = new Set(
    [...active].filter((id) => {
      const status = state.status.get(id);
      return status !== "completed" && status !== "skipped";
    }),
  );
  const runningPromises = new Set<Promise<void>>();

  while (pending.size > 0 || runningPromises.size > 0) {
    if (state.paused || state.cancelled) break;
    if (signal.aborted) {
      state.cancelled = true;
      break;
    }

    let progressed = false;
    const deadlocked: string[] = [];
    for (const nodeId of [...pending]) {
      if (state.status.get(nodeId) !== "pending") continue;
      const deps = incoming(graph, nodeId);
      const blocked = deps.some((edge) => {
        const sourceStatus = state.status.get(edge.source);
        return sourceStatus === "failed" || sourceStatus === "skipped";
      });
      if (blocked) {
        markSkipped(state, nodeId, "upstream dependency failed or was skipped");
        pending.delete(nodeId);
        progressed = true;
      }
    }

    const ready = [...pending].filter((nodeId) => {
      if (state.status.get(nodeId) !== "pending") return false;
      if (hasRunning(state)) {
        // allow independent nodes to queue
      }
      const deps = incoming(graph, nodeId);
      return deps.every((edge) => state.status.get(edge.source) === "completed");
    });

    for (const nodeId of ready) {
      if (state.paused || state.cancelled) break;
      if (runningCount(state) >= run.config.concurrency) break;
      const node = nodeById(graph, nodeId)!;
      const definition = resolve(node.data.nodeType)!;
      if (run.config.passiveOnly && ["intrusive", "exploit"].includes(definition.risk)) {
        markSkipped(state, nodeId, "passive-only mode");
        pending.delete(nodeId);
        progressed = true;
        continue;
      }
      bold: {
        const gate = evaluationGate(state, node);
        if (gate === "pause") {
          pending.delete(nodeId);
          break bold;
        }
        if (gate === "rejected") {
          pending.delete(nodeId);
          break bold;
        }
        if (node.data.nodeType === "loop") {
          pending.delete(nodeId);
          const promise = executeLoopNode(state, node)
            .catch((error) => handleNodeFailure(state, node, error))
            .finally(() => {
              runningPromises.delete(promise);
            });
          runningPromises.add(promise);
          progressed = true;
          continue;
        }
        pending.delete(nodeId);
        const promise = executeOuterNode(state, node)
          .catch((error) => handleNodeFailure(state, node, error))
          .finally(() => {
            runningPromises.delete(promise);
          });
        runningPromises.add(promise);
        progressed = true;
      }
    }

    if (state.paused || state.cancelled) {
      if (runningPromises.size > 0) {
        await Promise.race([...runningPromises]);
      }
      continue;
    }

    if (runningPromises.size === 0) {
      if (!progressed) {
        for (const nodeId of pending) {
          if (state.status.get(nodeId) === "pending") {
            deadlocked.push(nodeId);
            markSkipped(state, nodeId, "unresolved dependencies");
          }
        }
        pending = new Set();
      }
      continue;
    }

    await Promise.race([...runningPromises]);
    await Promise.resolve();
  }

  await Promise.all([...runningPromises]);

  finishRun(state);
}

function hasRunning(state: EngineState): boolean {
  return [...state.status.values()].some((status) => status === "running");
}

function runningCount(state: EngineState): number {
  return [...state.status.values()].filter((status) => status === "running")
    .length;
}

function markSkipped(state: EngineState, nodeId: string, reason: string) {
  if (state.status.get(nodeId) === "completed") return;
  state.status.set(nodeId, "skipped");
  state.skippedNodes += 1;
  addRunEvent(
    state.run.id,
    "warn",
    `Node skipped (${nodeId}): ${reason}`,
    nodeId,
  );
}

function evaluationGate(
  state: EngineState,
  node: FlowNode,
): "run" | "pause" | "rejected" {
  const definition = state.definitions.get(node.data.nodeType);
  if (!definition) return "run";
  const requiresApproval =
    definition.requiresApproval === true ||
    definition.risk === "exploit" ||
    node.data.nodeType === "hitl";
  if (!requiresApproval) return "run";
  const approvals = getRunApprovals(state.run.id);
  const decision = approvals[node.id];
  if (!decision) {
    const existing = getAwaitingNodeRun(state.run.id, node.id);
    if (state.status.get(node.id) === "awaiting_approval" || existing) {
      state.status.set(node.id, "awaiting_approval");
      state.paused = true;
      updateRun(state.run.id, { status: "awaiting_approval" });
      return "pause";
    }
    const inputs = gatherInputs(state, node, state.outputs);
    let runRecord;
    try {
      runRecord = startNodeRun({
        runId: state.run.id,
        nodeId: node.id,
        nodeType: node.data.nodeType,
        input: trimForStorage(inputs),
        params: node.data.params,
      });
      completeNodeRun(runRecord.id, {
        status: "awaiting_approval",
        output: { awaiting: true },
        checkpoint: false,
      });
    } catch {
      state.paused = true;
      return "pause";
    }
    state.status.set(node.id, "awaiting_approval");
    state.paused = true;
    updateRun(state.run.id, { status: "awaiting_approval" });
    addRunEvent(
      state.run.id,
      "warn",
      `Human approval required at ${node.data.nodeType}: ${
        node.data.params.prompt ?? "Approve this step?"
      }`,
      node.id,
      { nodeRunId: runRecord.id },
    );
    return "pause";
  }
  if (decision.startsWith("rejected")) {
    try {
      const pending = getAwaitingNodeRun(state.run.id, node.id);
      if (pending) {
        completeNodeRun(pending.id, {
          status: "skipped",
          output: { rejected: true },
          checkpoint: false,
        });
      } else {
        const runRecord = startNodeRun({
          runId: state.run.id,
          nodeId: node.id,
          nodeType: node.data.nodeType,
          input: trimForStorage(gatherInputs(state, node, state.outputs)),
          params: node.data.params,
        });
        completeNodeRun(runRecord.id, {
          status: "skipped",
          output: { rejected: true },
          checkpoint: false,
        });
      }
    } catch {
      /* ignore */
    }
    state.status.set(node.id, "skipped");
    state.cancelled = true;
    updateRun(state.run.id, {
      status: "cancelled",
      finishedAt: Date.now(),
      error: "Rejected by human at approval gate",
    });
    addRunEvent(
      state.run.id,
      "warn",
      `Approval rejected at ${node.id}; run cancelled.`,
      node.id,
    );
    return "rejected";
  }
  const pending = getAwaitingNodeRun(state.run.id, node.id);
  if (pending) deleteNodeRun(pending.id);
  return "run";
}

function restoreCheckpoints(state: EngineState) {
  const runs = getNodeRuns(state.run.id);
  for (const nodeRun of runs) {
    if (nodeRun.status !== "completed") continue;
    if (nodeRun.iteration !== 0) continue;
    if (state.loopBodies.has(nodeRun.nodeId)) continue;
    const output = nodeRun.output as Record<string, unknown> | null;
    if (!output || typeof output !== "object") continue;
    state.outputs.set(nodeRun.nodeId, output);
    state.status.set(nodeRun.nodeId, "completed");
    state.completedNodes += 1;
  }
  for (const nodeId of [...state.loopEnds]) {
    if (state.status.get(nodeId) === "completed") {
      const loopNodes = state.graph.nodes.filter(
        (node) => node.data.nodeType === "loop",
      );
      for (const loopNode of loopNodes) {
        const plan = getLoopPlan(state.graph, loopNode.id);
        if (plan?.endId === nodeId) {
          state.status.set(loopNode.id, "completed");
          state.outputs.set(loopNode.id, { item: null, index: null });
        }
      }
    }
  }
  if (runs.length > 0) {
    addRunEvent(
      state.run.id,
      "info",
      `Checkpoint restore: ${state.outputs.size} completed node output(s) reused`,
    );
  }
}

function memoizeFromParent(
  state: EngineState,
  parentRunId: string,
  fromNodeId: string,
  active: Set<string>,
) {
  const parentRuns = getNodeRuns(parentRunId);
  const outputs = new Map<string, Record<string, unknown>>();
  for (const nodeRun of parentRuns) {
    if (nodeRun.status !== "completed" || nodeRun.iteration !== 0) continue;
    const output = nodeRun.output as Record<string, unknown> | null;
    if (output && typeof output === "object") outputs.set(nodeRun.nodeId, output);
  }
  const ancestors = new Set<string>();
  const stack = incoming(state.graph, fromNodeId).map((edge) => edge.source);
  while (stack.length) {
    const current = stack.pop()!;
    if (ancestors.has(current)) continue;
    ancestors.add(current);
    for (const edge of incoming(state.graph, current)) stack.push(edge.source);
  }
  const descendants = new Set<string>([fromNodeId]);
  const queue = [fromNodeId];
  while (queue.length) {
    const current = queue.shift()!;
    for (const edge of state.graph.edges) {
      if (edge.source === current && !descendants.has(edge.target)) {
        descendants.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  for (const nodeId of active) {
    if (descendants.has(nodeId)) continue;
    if (state.loopBodies.has(nodeId) || state.loopEnds.has(nodeId)) continue;
    if (ancestors.has(nodeId) && outputs.has(nodeId)) {
      state.outputs.set(nodeId, outputs.get(nodeId)!);
      state.status.set(nodeId, "completed");
      state.completedNodes += 1;
    } else {
      state.status.set(nodeId, "skipped");
      state.skippedNodes += 1;
    }
  }
  addRunEvent(
    state.run.id,
    "info",
    `Run-from-node ${fromNodeId}: ${ancestors.size} upstream node(s) memoized from run ${parentRunId.slice(0, 8)}`,
  );
}

function gatherInputs(
  state: EngineState,
  node: FlowNode,
  outputs: Map<string, Record<string, unknown>>,
): Record<string, unknown[]> {
  const definition = state.definitions.get(node.data.nodeType);
  const inputs: Record<string, unknown[]> = {};
  for (const port of definition?.inputs ?? []) inputs[port.id] = [];
  for (const edge of incoming(state.graph, node.id)) {
    const sourceOutputs = outputs.get(edge.source);
    if (!sourceOutputs) continue;
    const sourceHandle = edge.sourceHandle ?? "out";
    const value = sourceOutputs[sourceHandle];
    const targetHandle = edge.targetHandle ?? "in";
    const targetPort = definition?.inputs.find((port) => port.id === targetHandle);
    const coerced = targetPort
      ? coerceForPort(value, targetPort.type)
      : value;
    if (!inputs[targetHandle]) inputs[targetHandle] = [];
    inputs[targetHandle].push(...flatten(coerced));
  }
  return inputs;
}

function buildExecContext(
  state: EngineState,
  node: FlowNode,
  inputs: Record<string, unknown[]>,
  iteration: number,
  nodeSignal: AbortSignal,
): { ctx: ExecContext; logs: () => { stdout: string; stderr: string; exitCode: number | null } } {
  const definition = state.definitions.get(node.data.nodeType)!;
  const params = { ...node.data.params };
  const toolStdout: string[] = [];
  const toolStderr: string[] = [];
  let lastExit: number | null = null;
  const context: ExecContext = {
    run: state.run,
    node,
    definition,
    params,
    inputs,
    scope: state.scope,
    signal: nodeSignal,
    iteration,
    config: state.run.config,
    log: (message, level = "info", data) => {
      addRunEvent(
        state.run.id,
        level,
        iteration > 0 ? `[iter ${iteration + 1}] ${message}` : message,
        node.id,
        data,
      );
    },
    fetchUrl: (url, options = {}) =>
      safeFetch(url, state.scope, {
        ...options,
        signal: nodeSignal,
      }),
    saveEvidence: (name, content) =>
      saveEvidence(state.run.id, node.id, name, content),
    saveFinding: (finding: FindingInput) =>
      createFinding({
        ...finding,
        runId: state.run.id,
        nodeId: node.id,
        evidence: trimForStorage(finding.evidence) as Record<string, unknown>,
      }),
    isKnownFp: (input) => Boolean(findKnownFp(input)),
    runTool: async (binary, args, options = {}) => {
      if (definition.requiresScope && RAW_EGRESS_TOOLS.has(binary)) {
        throw new Error(
          `${binary} requires raw network egress, which is disabled until a scope-enforcing transport gateway is configured`,
        );
      }
      context.log(`$ ${shellQuote(binary)} ${args.map(shellQuote).join(" ")}`.slice(0, 1500));
      const network = state.customTools.has(node.data.nodeType) || !definition.requiresScope
        ? "none"
        : egressNetwork();
      context.log(`Container ${toolImage()} · network ${network}`);
      const proxiedArgs = state.egress && !state.customTools.has(node.data.nodeType)
        ? proxyToolArguments(binary, args, state.egress.proxyUrl)
        : args;
      const result = await runTool(binary, proxiedArgs, {
        ...options,
        env: state.egress
          ? { ...(options.env ?? {}), ...state.egress.environment }
          : options.env,
        signal: nodeSignal,
        network,
      });
      toolStdout.push(result.stdout);
      toolStderr.push(result.stderr);
      lastExit = result.exitCode;
      if (result.error && !result.timedOut) {
        context.log(`${binary}: ${result.error}`, "warn");
      }
      return result;
    },
    runShell: async (command, options = {}) => {
      context.log(`Custom command in container ${toolImage()} · network none`);
      const result = await runShell(command, {
        ...options,
        signal: nodeSignal,
        network: "none",
      });
      toolStdout.push(result.stdout);
      toolStderr.push(result.stderr);
      lastExit = result.exitCode;
      return result;
    },
    toolLogs: () => ({
      stdout: trimString(toolStdout.join("\n"), 200_000),
      stderr: trimString(toolStderr.join("\n"), 100_000),
      exitCode: lastExit,
    }),
  };
  return {
    ctx: context,
    logs: () => ({
      stdout: trimString(toolStdout.join("\n"), 200_000),
      stderr: trimString(toolStderr.join("\n"), 100_000),
      exitCode: lastExit,
    }),
  };
}

function persistCompletion(
  state: EngineState,
  node: FlowNode,
  nodeRunId: string,
  status: Exclude<NodeStatus, "pending">,
  inputs: unknown,
  outputs: unknown,
  stdout: string,
  stderr: string,
  exitCode: number | null,
  iteration: number,
  startedAt: number,
) {
  const prev = lastNodeHash(state.run.id);
  const finishedAt = Date.now();
  const storedInput = trimForStorage(inputs);
  const storedOutput = trimForStorage(outputs);
  return persistNodeCompletionAudit({
    previousHash: prev,
    runId: state.run.id,
    nodeId: node.id,
    nodeType: node.data.nodeType,
    iteration,
    status,
    input: storedInput,
    output: storedOutput,
    stdout,
    stderr,
    exitCode,
    startedAt,
    finishedAt,
  }, ({ hash, previousHash }) => {
    completeNodeRun(nodeRunId, {
      status,
      output: storedOutput,
      stdout,
      stderr,
      exitCode,
      hash,
      prevHash: previousHash,
      checkpoint: status === "completed",
      finishedAt,
    });
  });
}

function handleNodeFailure(
  state: EngineState,
  node: FlowNode,
  error: unknown,
) {
  const message =
    error instanceof ScopeViolation
      ? error.message
      : error instanceof Error
        ? error.message
        : String(error);
  if (state.status.get(node.id) === "skipped") return;
  state.status.set(node.id, "failed");
  state.failedNodes += 1;
  addRunEvent(
    state.run.id,
    "error",
    `Node ${node.data.nodeType} failed: ${message}`,
    node.id,
  );
}

async function executeOuterNode(state: EngineState, node: FlowNode) {
  if (state.signal.aborted) {
    markSkipped(state, node.id, "run cancelled");
    return;
  }
  await executeNode(state, node, 0, state.outputs);
}

async function executeNode(
  state: EngineState,
  node: FlowNode,
  iteration: number,
  outputs: Map<string, Record<string, unknown>>,
) {
  const definition = state.definitions.get(node.data.nodeType);
  if (!definition) {
    throw new Error(`Unknown node type: ${node.data.nodeType}`);
  }
  const executor = getExecutor(node.data.nodeType, state.customTools.get(node.data.nodeType));
  if (!executor) {
    throw new Error(`No executor registered for ${node.data.nodeType}`);
  }
  const inputs = gatherInputs(state, node, outputs);
  const nodeRun = startNodeRun({
    runId: state.run.id,
    nodeId: node.id,
    nodeType: node.data.nodeType,
    iteration,
    input: trimForStorage(inputs),
    params: node.data.params,
  });
  const startedAt = nodeRun.startedAt;
  state.status.set(node.id, "running");
  addRunEvent(
    state.run.id,
    "info",
    `${definition.label} started${iteration > 0 ? ` (iteration ${iteration + 1})` : ""}`,
    node.id,
    { nodeRunId: nodeRun.id },
  );

  const nodeController = new AbortController();
  const onRunAbort = () => nodeController.abort(state.signal.reason);
  state.signal.addEventListener("abort", onRunAbort, { once: true });
  const timeoutMs = Math.max(30, state.run.config.timeoutSec) * 1000;
  const timer = setTimeout(
    () => nodeController.abort(new Error("Node timeout exceeded")),
    timeoutMs,
  );

  const { ctx, logs } = buildExecContext(
    state,
    node,
    inputs,
    iteration,
    nodeController.signal,
  );

  try {
    const result = (await executor(ctx)) ?? {};
    const tool = logs();
    persistCompletion(
      state,
      node,
      nodeRun.id,
      "completed",
      inputs,
      result,
      tool.stdout,
      tool.stderr,
      tool.exitCode,
      iteration,
      startedAt,
    );
    outputs.set(node.id, result);
    state.status.set(node.id, "completed");
    state.completedNodes += 1;
    addRunEvent(
      state.run.id,
      "success",
      `${definition.label} completed${iteration > 0 ? ` (iteration ${iteration + 1})` : ""}`,
      node.id,
    );
  } catch (error) {
    const tool = logs();
    persistCompletion(
      state,
      node,
      nodeRun.id,
      "failed",
      inputs,
      { error: error instanceof Error ? error.message : String(error) },
      tool.stdout,
      tool.stderr,
      tool.exitCode,
      iteration,
      startedAt,
    );
    throw error;
  } finally {
    clearTimeout(timer);
    state.signal.removeEventListener("abort", onRunAbort);
  }
}

async function executeLoopNode(state: EngineState, node: FlowNode) {
  const plan = getLoopPlan(state.graph, node.id);
  if (!plan) throw new Error("Loop has no reachable Loop End node");
  if (state.signal.aborted) {
    markSkipped(state, node.id, "run cancelled");
    return;
  }
  const endNode = nodeById(state.graph, plan.endId);
  if (!endNode) throw new Error("Loop End node missing");
  const inputs = gatherInputs(state, node, state.outputs);
  const rawItems = flatten(inputs.in ?? []);
  const maxIterations = Math.min(
    Number(node.data.params.maxIterations ?? 50),
    Math.max(1, state.run.config.concurrency * 100),
  );
  const items = rawItems.slice(0, maxIterations);
  if (rawItems.length > maxIterations) {
    addRunEvent(
      state.run.id,
      "warn",
      `Loop capped at ${maxIterations} iterations (was ${rawItems.length})`,
      node.id,
    );
  }
  const loopRun = startNodeRun({
    runId: state.run.id,
    nodeId: node.id,
    nodeType: node.data.nodeType,
    input: trimForStorage({ items: items.length }),
    params: node.data.params,
  });
  const startedAt = loopRun.startedAt;
  state.status.set(node.id, "running");
  addRunEvent(
    state.run.id,
    "info",
    `For Each started: ${items.length} iteration(s)`,
    node.id,
  );

  for (const bodyNodeId of plan.body) {
    const bodyNode = nodeById(state.graph, bodyNodeId);
    if (bodyNode?.data.nodeType === "loop") {
      throw new Error("Nested loops are not supported");
    }
    const bodyDefinition = state.definitions.get(bodyNode?.data.nodeType ?? "");
    if (
      bodyNode &&
      (bodyDefinition?.requiresApproval || bodyNode.data.nodeType === "hitl")
    ) {
      throw new Error(
        "HITL / approval nodes inside a loop body are not supported in this version",
      );
    }
  }

  const concurrency = Math.max(
    1,
    Math.min(Number(node.data.params.concurrency ?? 3), 16),
  );
  const iterationResults = await mapPool(
    items,
    concurrency,
    async (item, index) => {
      const iterationOutputs = new Map(state.outputs);
      iterationOutputs.set(node.id, { item, index });
      await runLoopIteration(state, plan.body, iterationOutputs, index + 1);
      const endInputs = gatherInputs(state, endNode, iterationOutputs);
      return flatten(Object.values(endInputs)).map((value) => value);
    },
  );

  const aggregated = iterationResults.flat();
  const endRun = startNodeRun({
    runId: state.run.id,
    nodeId: endNode.id,
    nodeType: endNode.data.nodeType,
    input: trimForStorage({ iterations: items.length, collected: aggregated.length }),
    params: endNode.data.params,
  });
  const endStartedAt = endRun.startedAt;
  persistCompletion(
    state,
    endNode,
    endRun.id,
    "completed",
    { iterations: items.length },
    { out: aggregated },
    "",
    "",
    null,
    0,
    endStartedAt,
  );
  state.outputs.set(endNode.id, { out: aggregated });
  state.status.set(endNode.id, "completed");
  state.completedNodes += 1;

  persistCompletion(
    state,
    node,
    loopRun.id,
    "completed",
    { items: items.length },
    { item: null, index: null, iterations: items.length },
    "",
    "",
    null,
    0,
    startedAt,
  );
  state.outputs.set(node.id, { item: null, index: null });
  state.status.set(node.id, "completed");
  state.completedNodes += 1;
  addRunEvent(
    state.run.id,
    "success",
    `For Each completed: ${items.length} iteration(s), ${aggregated.length} aggregated item(s)`,
    node.id,
  );
}

async function runLoopIteration(
  state: EngineState,
  body: Set<string>,
  outputs: Map<string, Record<string, unknown>>,
  iteration: number,
) {
  const pending = new Set(body);
  const localStatus = new Map<string, NodeStatus>();
  for (const id of pending) localStatus.set(id, "pending");
  const promises = new Set<Promise<void>>();
  const concurrency = 4;

  while (pending.size > 0 || promises.size > 0) {
    if (state.signal.aborted) throw new Error("Run cancelled");
    let launched = false;
    for (const nodeId of [...pending]) {
      const deps = incoming(state.graph, nodeId);
      const depFailed = deps.some((edge) => {
        if (body.has(edge.source)) {
          return localStatus.get(edge.source) === "failed" || localStatus.get(edge.source) === "skipped";
        }
        return !outputs.has(edge.source);
      });
      if (depFailed) {
        localStatus.set(nodeId, "skipped");
        pending.delete(nodeId);
        continue;
      }
      const ready = deps.every((edge) => {
        if (body.has(edge.source)) {
          return localStatus.get(edge.source) === "completed";
        }
        return outputs.has(edge.source);
      });
      if (!ready) continue;
      if (promises.size >= concurrency) break;
      pending.delete(nodeId);
      localStatus.set(nodeId, "running");
      const node = nodeById(state.graph, nodeId)!;
      const promise = executeNode(state, node, iteration, outputs)
        .then(() => {
          localStatus.set(nodeId, "completed");
        })
        .catch(async (error) => {
          localStatus.set(nodeId, "failed");
          state.status.set(nodeId, "failed");
          const message = error instanceof Error ? error.message : String(error);
          addRunEvent(
            state.run.id,
            "error",
            `Loop iteration ${iteration}: ${node.data.nodeType} failed: ${message}`,
            nodeId,
          );
          throw error;
        })
        .finally(() => {
          promises.delete(promise);
        });
      promises.add(promise);
      launched = true;
    }
    if (promises.size === 0) {
      if (!launched) {
        for (const nodeId of pending) localStatus.set(nodeId, "skipped");
        break;
      }
      continue;
    }
    try {
      await Promise.race([...promises]);
    } catch {
      await Promise.allSettled([...promises]);
      throw new Error(`Loop iteration ${iteration} failed`);
    }
  }
  await Promise.allSettled([...promises]);
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from(
    { length: Math.max(1, Math.min(concurrency, items.length)) },
    async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        results[index] = await worker(items[index]!, index);
      }
    },
  );
  const settled = await Promise.allSettled(runners);
  const failure = settled.find((entry) => entry.status === "rejected");
  if (failure && failure.status === "rejected") throw failure.reason;
  return results;
}

function finishRun(state: EngineState) {
  if (state.paused) {
    updateRun(state.run.id, { status: "awaiting_approval" });
    addRunEvent(
      state.run.id,
      "warn",
      "Run paused and waiting for human approval.",
    );
    return;
  }
  if (state.cancelled || state.signal.aborted) {
    updateRun(state.run.id, {
      status: "cancelled",
      finishedAt: Date.now(),
      error: state.run.error ?? "Run cancelled",
    });
    addRunEvent(state.run.id, "warn", "Run cancelled.");
    return;
  }
  const status =
    state.failedNodes > 0
      ? state.completedNodes > 0
        ? "completed_with_errors"
        : "failed"
      : "completed";
  updateRun(state.run.id, {
    status,
    finishedAt: Date.now(),
    error:
      state.failedNodes > 0
        ? `${state.failedNodes} node(s) failed`
        : null,
  });
  addRunEvent(
    state.run.id,
    status === "completed" ? "success" : "warn",
    `Run ${status}: ${state.completedNodes} completed, ${state.failedNodes} failed, ${state.skippedNodes} skipped.`,
  );
}

export function verifyAuditChain(runId: string): {
  valid: boolean;
  checked: number;
  brokenAt: string | null;
} {
  const runs = getNodeRuns(runId).filter(
    (nodeRun) => nodeRun.hash && nodeRun.finishedAt !== null,
  );
  const hashes = new Set(runs.map((nodeRun) => nodeRun.hash!));
  let genesis = 0;
  for (const nodeRun of runs) {
    if (!nodeRun.prevHash) genesis += 1;
    else if (!hashes.has(nodeRun.prevHash)) {
      return {
        valid: false,
        checked: runs.length,
        brokenAt: `${nodeRun.nodeId}#${nodeRun.iteration}`,
      };
    }
    const expected = nodeCompletionHash({
      previousHash: nodeRun.prevHash,
      runId: nodeRun.runId,
      nodeId: nodeRun.nodeId,
      nodeType: nodeRun.nodeType,
      iteration: nodeRun.iteration,
      status: nodeRun.status,
      input: nodeRun.input,
      output: nodeRun.output,
      stdout: nodeRun.stdout ?? "",
      stderr: nodeRun.stderr ?? "",
      exitCode: nodeRun.exitCode,
      startedAt: nodeRun.startedAt,
      finishedAt: nodeRun.finishedAt!,
    });
    if (expected !== nodeRun.hash) {
      return {
        valid: false,
        checked: runs.length,
        brokenAt: `${nodeRun.nodeId}#${nodeRun.iteration}:content-hash`,
      };
    }
  }
  if (genesis > 1) {
    return {
      valid: false,
      checked: runs.length,
      brokenAt: "multiple-genesis-records",
    };
  }
  return { valid: true, checked: runs.length, brokenAt: null };
}

export interface SingleNodeTestResult {
  runId: string;
  status: string;
  output: unknown;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  events: RunEvent[];
}

export async function testSingleNode(input: {
  run: RunSummary;
  graph: FlowGraph;
  nodeId: string;
  sourceRunId?: string;
}): Promise<SingleNodeTestResult> {
  const { run, graph, nodeId, sourceRunId } = input;
  const version = getFlowVersion(run.flowId, run.flowVersion);
  if (!version) throw new Error("Flow version not found");
  const customTools = new Map(listCustomTools().map((tool) => [tool.id, tool]));
  const definitions = new Map<string, NodeDefinition>([...BUILTIN_MAP.entries()]);
  for (const tool of customTools.values()) {
    definitions.set(tool.id, customToolDefinition(tool));
  }
  const node = graph.nodes.find((item) => item.id === nodeId);
  if (!node) throw new Error("Node not found in graph");
  const definition = definitions.get(node.data.nodeType);
  if (!definition) throw new Error("Node definition not found");
  if (definition.runnable === false) {
    throw new Error(`${definition.label} cannot be tested in isolation`);
  }
  if (definition.requiresApproval || definition.risk === "exploit") {
    throw new Error(
      `${definition.label} requires human approval; run the full workflow to use the approval gate`,
    );
  }
  const scope = new ScopeGuard(run.scope.allow, run.scope.deny);
  const requiresContainer = requiresContainerRuntime(
    { nodes: [node], edges: [] },
    definitions,
  );
  if (requiresContainer) {
    await preflightDocker(undefined, { requireNetwork: Boolean(definition.requiresScope) });
  }
  const egress = requiresContainer && definition.requiresScope
    ? await startEgressProxy(scope)
    : null;
  if (egress) {
    try {
      await verifyEgressGateway(egress, egressNetwork());
    } catch (error) {
      await egress.close().catch(() => undefined);
      throw error;
    }
  }
  const state: EngineState = {
    run,
    graph,
    definitions,
    customTools,
    scope,
    egress,
    signal: new AbortController().signal,
    status: new Map([[nodeId, "pending"]]),
    outputs: new Map(),
    paused: false,
    cancelled: false,
    failedNodes: 0,
    completedNodes: 0,
    skippedNodes: 0,
    loopBodies: new Set(),
    loopEnds: new Set(),
  };
  if (sourceRunId) {
    const runs = getNodeRuns(sourceRunId);
    for (const nodeRun of runs) {
      if (nodeRun.status !== "completed" || nodeRun.iteration !== 0) continue;
      const output = nodeRun.output as Record<string, unknown> | null;
      if (output && typeof output === "object") {
        state.outputs.set(nodeRun.nodeId, output);
      }
    }
  }
  updateRun(run.id, { status: "running", startedAt: Date.now() });
  const nodeRun = startNodeRun({
    runId: run.id,
    nodeId: node.id,
    nodeType: node.data.nodeType,
    input: trimForStorage(gatherInputs(state, node, state.outputs)),
    params: node.data.params,
  });
  const startedAt = nodeRun.startedAt;
  const inputs = gatherInputs(state, node, state.outputs);
  const { ctx, logs } = buildExecContext(
    state,
    node,
    inputs,
    0,
    state.signal,
  );
  try {
    const executor = getExecutor(
      node.data.nodeType,
      customTools.get(node.data.nodeType),
    );
    if (!executor) throw new Error("No executor for node");
    const output = (await executor(ctx)) ?? {};
    const tool = logs();
    persistCompletion(
      state,
      node,
      nodeRun.id,
      "completed",
      inputs,
      output,
      tool.stdout,
      tool.stderr,
      tool.exitCode,
      0,
      startedAt,
    );
    updateRun(run.id, { status: "completed", finishedAt: Date.now() });
    return {
      runId: run.id,
      status: "completed",
      output: trimForStorage(output),
      stdout: tool.stdout,
      stderr: tool.stderr,
      exitCode: tool.exitCode,
      events: [],
    };
  } catch (error) {
    const tool = logs();
    persistCompletion(
      state,
      node,
      nodeRun.id,
      "failed",
      inputs,
      { error: error instanceof Error ? error.message : String(error) },
      tool.stdout,
      tool.stderr,
      tool.exitCode,
      0,
      startedAt,
    );
    updateRun(run.id, {
      status: "failed",
      finishedAt: Date.now(),
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    await egress?.close();
  }
}

export { deriveScope };
