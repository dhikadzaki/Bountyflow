import { getBuiltinDefinition, BUILTIN_NODES } from "./catalog";
import { extractHost } from "./scope";
import { canConnect } from "./types";
import type {
  DataType,
  FlowEdge,
  FlowGraph,
  FlowNode,
  NodeDefinition,
} from "./types";

export type DefinitionResolver = (
  type: string,
) => NodeDefinition | undefined;

export const resolveBuiltin: DefinitionResolver = (type) =>
  getBuiltinDefinition(type);

export function outgoing(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return graph.edges.filter((e) => e.source === nodeId);
}

export function incoming(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return graph.edges.filter((e) => e.target === nodeId);
}

export function nodeById(
  graph: FlowGraph,
  nodeId: string,
): FlowNode | undefined {
  return graph.nodes.find((n) => n.id === nodeId);
}

export function outputType(
  node: FlowNode | undefined,
  handle: string | null | undefined,
  resolve: DefinitionResolver,
): DataType | null {
  if (!node?.data?.nodeType) return null;
  const definition = resolve(node.data.nodeType);
  if (!definition) return null;
  const port = definition.outputs.find((p) => p.id === (handle ?? "out"));
  return port?.type ?? null;
}

export function inputType(
  node: FlowNode | undefined,
  handle: string | null | undefined,
  resolve: DefinitionResolver,
): DataType | null {
  if (!node?.data?.nodeType) return null;
  const definition = resolve(node.data.nodeType);
  if (!definition) return null;
  const port = definition.inputs.find((p) => p.id === (handle ?? "in"));
  return port?.type ?? null;
}

export function connectionError(
  graph: FlowGraph,
  edge: Pick<FlowEdge, "source" | "sourceHandle" | "target" | "targetHandle">,
  resolve: DefinitionResolver = resolveBuiltin,
): string | null {
  const source = graph.nodes.find((n) => n.id === edge.source);
  const target = graph.nodes.find((n) => n.id === edge.target);
  if (!source || !target) return "Edge references an unknown node.";
  const sType = outputType(source, edge.sourceHandle, resolve);
  const tType = inputType(target, edge.targetHandle, resolve);
  if (!sType) return "Unknown source port.";
  if (!tType) return "Unknown target port.";
  if (!canConnect(sType, tType)) {
    return `Incompatible ports: ${sType} cannot connect to ${tType}.`;
  }
  if (wouldCreateCycle(graph, edge.source, edge.target)) {
    return "Connection would create a cycle. Workflows must be DAGs.";
  }
  return null;
}

function wouldCreateCycle(
  graph: FlowGraph,
  source: string,
  target: string,
): boolean {
  if (source === target) return true;
  const stack = [target];
  const seen = new Set<string>();
  while (stack.length) {
    const current = stack.pop()!;
    if (current === source) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const e of graph.edges) {
      if (e.source === current) stack.push(e.target);
    }
  }
  return false;
}

export interface GraphValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function validateGraph(
  graph: FlowGraph,
  resolve: DefinitionResolver = resolveBuiltin,
): GraphValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!Array.isArray(graph.nodes) || graph.nodes.length === 0) {
    return { ok: false, errors: ["Workflow has no nodes."], warnings };
  }

  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (ids.has(node.id)) errors.push(`Duplicate node id: ${node.id}`);
    ids.add(node.id);
    if (!resolve(node.data?.nodeType)) {
      errors.push(`Unknown node type: ${node.data?.nodeType}`);
    }
  }

  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const startCount = graph.nodes.filter(
    (n) => n.data?.nodeType === "start",
  ).length;
  if (startCount === 0) warnings.push("No Start node found.");
  if (startCount > 1) errors.push("Only one Start node is allowed.");

  for (const e of graph.edges) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) {
      errors.push(`Edge ${e.id} references a missing node.`);
      continue;
    }
    const error = connectionError(graph, e, resolve);
    if (error) errors.push(error);
  }

  if (hasCycle(graph)) errors.push("Graph contains a cycle.");

  const needsScope = graph.nodes.some(
    (n) => resolve(n.data?.nodeType)?.requiresScope,
  );
  if (needsScope) {
    if (!graph.nodes.some((n) => n.data?.nodeType === "scope-guard")) {
      errors.push("Scope Guard node is mandatory for workflows with network nodes.");
    }
    if (!graph.nodes.some((n) => n.data?.nodeType === "target-input")) {
      errors.push("Target Input node is mandatory for workflows with network nodes.");
    }
  }

  const loopIds = graph.nodes
    .filter((n) => n.data?.nodeType === "loop")
    .map((n) => n.id);
  if (loopIds.length > 0 && !graph.nodes.some((n) => n.data?.nodeType === "loop-end")) {
    errors.push("Each For Each node requires a Loop End node.");
  }
  if (loopIds.length > 1) {
    warnings.push("Nested or multiple loops are not fully supported yet.");
  }
  for (const id of loopIds) {
    const ends = findLoopEnds(graph, id);
    if (ends.length === 0) {
      errors.push(`For Each node ${id} has no reachable Loop End.`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function hasCycle(graph: FlowGraph): boolean {
  const colors = new Map<string, number>();
  const visit = (id: string): boolean => {
    const state = colors.get(id) ?? 0;
    if (state === 1) return true;
    if (state === 2) return false;
    colors.set(id, 1);
    for (const e of graph.edges) {
      if (e.source === id && visit(e.target)) return true;
    }
    colors.set(id, 2);
    return false;
  };
  for (const node of graph.nodes) {
    if (visit(node.id)) return true;
  }
  return false;
}

export function findLoopEnds(graph: FlowGraph, loopId: string): string[] {
  const result = new Set<string>();
  const seen = new Set<string>();
  const stack = outgoing(graph, loopId).map((e) => e.target);
  while (stack.length) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    const node = nodeById(graph, current);
    if (node?.data?.nodeType === "loop-end") {
      result.add(current);
      continue;
    }
    for (const e of outgoing(graph, current)) stack.push(e.target);
  }
  return [...result];
}

export interface LoopPlan {
  loopId: string;
  endId: string;
  body: Set<string>;
}

export function getLoopPlan(
  graph: FlowGraph,
  loopId: string,
): LoopPlan | null {
  const ends = findLoopEnds(graph, loopId);
  if (ends.length === 0) return null;
  const endId = ends[0];
  const body = new Set<string>();
  const stack = outgoing(graph, loopId).map((e) => e.target);
  while (stack.length) {
    const current = stack.pop()!;
    if (current === endId || body.has(current)) continue;
    body.add(current);
    const node = nodeById(graph, current);
    if (!node) continue;
    for (const e of outgoing(graph, current)) stack.push(e.target);
  }
  return { loopId, endId, body };
}

export function topologicalOrder(graph: FlowGraph): FlowNode[] {
  const indegree = new Map<string, number>();
  graph.nodes.forEach((n) => indegree.set(n.id, 0));
  for (const e of graph.edges) {
    indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1);
  }
  const queue = graph.nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0);
  const order: FlowNode[] = [];
  while (queue.length) {
    const node = queue.shift()!;
    order.push(node);
    for (const e of graph.edges.filter((edge) => edge.source === node.id)) {
      const remaining = (indegree.get(e.target) ?? 0) - 1;
      indegree.set(e.target, remaining);
      if (remaining === 0) {
        const next = nodeById(graph, e.target);
        if (next) queue.push(next);
      }
    }
  }
  return order.length === graph.nodes.length ? order : [];
}

export function flatten(value: unknown): unknown[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    const result: unknown[] = [];
    for (const item of value) {
      if (Array.isArray(item)) result.push(...flatten(item));
      else result.push(item);
    }
    return result;
  }
  return [value];
}

export function itemUrl(item: unknown): string | null {
  if (typeof item === "string") {
    if (/^https?:\/\//i.test(item)) return item;
    return `https://${item}`;
  }
  if (item && typeof item === "object") {
    const object = item as Record<string, unknown>;
    for (const key of ["url", "target", "host", "finalUrl"]) {
      const value = object[key];
      if (typeof value === "string" && value.trim()) {
        return /^https?:\/\//i.test(value) ? value : `https://${value}`;
      }
    }
  }
  return null;
}

export function hostOf(item: unknown): string | null {
  const url = itemUrl(item);
  if (url) return extractHost(url);
  if (typeof item === "string") return extractHost(item);
  return null;
}

function hostWithPort(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  try {
    const url = new URL(raw.includes("://") ? raw : `http://${raw}`);
    return url.port ? `${url.hostname}:${url.port}` : url.hostname;
  } catch {
    return extractHost(raw);
  }
}

export function coerceForPort(
  value: unknown,
  targetType: DataType,
  sourceType?: DataType,
): unknown {
  const items = flatten(value);
  switch (targetType) {
    case "target-list":
    case "host-list": {
      const hosts = new Set<string>();
      for (const item of items) {
        if (typeof item === "string" && item.trim()) {
          const host = hostWithPort(item);
          if (host) hosts.add(host);
        } else if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          const candidate =
            record.host ?? record.subdomain ?? record.name ?? itemUrl(record);
          if (typeof candidate === "string") {
            const host = hostWithPort(candidate);
            if (host) hosts.add(host);
          }
        }
      }
      return [...hosts];
    }
    case "subdomain-list": {
      const hosts = new Set<string>();
      for (const item of items) {
        if (typeof item === "string" && item.trim()) {
          const host = extractHost(item);
          if (host) hosts.add(host);
        } else if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          const candidate =
            record.host ?? record.subdomain ?? record.name ?? itemUrl(record);
          if (typeof candidate === "string") {
            const host = extractHost(candidate);
            if (host) hosts.add(host);
          }
        }
      }
      return [...hosts];
    }
    case "url-list": {
      const urls = new Set<string>();
      for (const item of items) {
        const url = itemUrl(item);
        if (url) urls.add(url);
      }
      return [...urls];
    }
    case "http-response-list": {
      return items.map((item) => {
        if (typeof item === "string") {
          const url = itemUrl(item);
          return {
            url: url ?? item,
            status: null,
            headers: {},
            body: null,
            title: null,
            tech: [],
            contentLength: null,
          };
        }
        return item;
      });
    }
    case "signal-candidate-list":
    case "finding-list": {
      if (sourceType === "http-response-list" || sourceType === "url-list") {
        return items
          .map((item) => {
            const url = itemUrl(item);
            if (!url) return null;
            return {
              url,
              target: url,
              host: extractHost(url),
              signalType: "endpoint",
              detector: "passthrough",
              statusCode:
                item && typeof item === "object"
                  ? ((item as Record<string, unknown>).status as number | null)
                  : null,
            };
          })
          .filter(Boolean);
      }
      return items;
    }
    case "number":
      return typeof value === "number" ? value : Number(value ?? 0);
    case "boolean":
      return Boolean(value);
    case "json":
    case "any":
    default:
      return Array.isArray(value) ? value : value;
  }
}

export const NODE_DEFINITION_COUNT = BUILTIN_NODES.length;
