import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import {
  createRun,
  getFlow,
} from "@/lib/server/db";
import {
  buildDefinitions,
  buildScopeForGraph,
  testSingleNode,
} from "@/lib/server/engine";
import { nodeById } from "@/lib/graph";
import { ScopeGuard } from "@/lib/scope";
import type { FlowGraph, RunConfig } from "@/lib/types";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const flow = getFlow(id);
    if (!flow) return errorJson("Flow not found", 404);
    const body = await readJson<{
      nodeId?: string;
      graph?: FlowGraph;
      target?: string;
      sourceRunId?: string;
      config?: Partial<RunConfig>;
    }>(request);
    if (!body.nodeId) return errorJson("nodeId is required", 422);
    const graph = body.graph ?? flow.graph;
    const node = nodeById(graph, body.nodeId);
    if (!node) return errorJson("Node not found", 404);
    const definitions = buildDefinitions();
    const definition = definitions.get(node.data.nodeType);
    if (!definition) return errorJson("Unknown node type", 422);
    const targetInput = graph.nodes.find(
      (item) => item.data.nodeType === "target-input",
    );
    const target = (
      body.target?.trim() ||
      String(targetInput?.data.params.targets ?? "").split(/[\n,]/)[0] ||
      ""
    ).trim();
    if (definition.requiresScope && !target && !body.sourceRunId) {
      return errorJson(
        "This node needs a target or a previous run for memoized inputs",
        422,
      );
    }
    const { scope } = buildScopeForGraph(graph);
    if (definition.requiresScope && scope.allow.length === 0) {
      return errorJson("Scope allowlist is empty", 422);
    }
    if (definition.requiresScope && target) {
      const decision = new ScopeGuard(scope.allow, scope.deny).check(target);
      if (!decision.allowed) {
        return errorJson(
          `Target is outside the approved scope (${decision.reason}); update the Scope Guard allowlist first`,
          422,
        );
      }
    }
    const run = createRun({
      flowId: id,
      flowVersion: flow.version,
      flowName: `${flow.name} · node test`,
      target,
      scope,
      config: {
        concurrency: 1,
        timeoutSec: Math.max(
          30,
          Math.min(3600, Number(body.config?.timeoutSec ?? 300)),
        ),
        passiveOnly: false,
        stopOnError: true,
      },
    });
    const test = await testSingleNode({
      run,
      graph,
      nodeId: body.nodeId,
      sourceRunId: body.sourceRunId,
    });
    return json({ test, run });
  } catch (error) {
    return errorJson(messageOf(error), 500);
  }
}
