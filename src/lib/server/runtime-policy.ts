import type { FlowGraph, NodeDefinition, RunConfig } from "../types";

const IN_PROCESS_NODE_TYPES = new Set([
  "start",
  "target-input",
  "scope-guard",
  "output",
  "condition",
  "merge",
  "loop",
  "loop-end",
  "hitl",
]);

export function requiresContainerRuntime(
  graph: FlowGraph,
  definitions: Map<string, NodeDefinition>,
): boolean {
  return graph.nodes.some((node) => {
    const definition = definitions.get(node.data.nodeType);
    return Boolean(definition?.runnable) && !IN_PROCESS_NODE_TYPES.has(node.data.nodeType);
  });
}

function boundedInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
  name: string,
): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return parsed;
}

function booleanValue(value: unknown, fallback: boolean, name: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new Error(`${name} must be a boolean`);
  return value;
}

export function parseRunConfig(input: Partial<RunConfig> = {}): RunConfig {
  return {
    concurrency: boundedInteger(input.concurrency, 4, 1, 32, "concurrency"),
    timeoutSec: boundedInteger(input.timeoutSec, 900, 30, 3600, "timeoutSec"),
    passiveOnly: booleanValue(input.passiveOnly, false, "passiveOnly"),
    stopOnError: booleanValue(input.stopOnError, false, "stopOnError"),
  };
}
