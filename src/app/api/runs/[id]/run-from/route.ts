import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import {
  addRunEvent,
  createRun,
  getFlow,
  getFlowVersion,
  getRun,
} from "@/lib/server/db";
import {
  buildScopeForGraph,
  startEngine,
} from "@/lib/server/engine";
import { getLoopPlan, nodeById } from "@/lib/graph";
import { ScopeGuard } from "@/lib/scope";
import type { RunConfig } from "@/lib/types";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const parent = getRun(id);
    if (!parent) return errorJson("Parent run not found", 404);
    const body = await readJson<{
      nodeId?: string;
      target?: string;
      config?: Partial<RunConfig>;
    }>(request);
    if (!body.nodeId) return errorJson("nodeId is required", 422);
    const flow = getFlow(parent.flowId);
    if (!flow) return errorJson("Flow not found", 404);
    const version = getFlowVersion(parent.flowId, parent.flowVersion);
    if (!version) return errorJson("Flow version not found", 404);
    const node = nodeById(version.graph, body.nodeId);
    if (!node) return errorJson("Node not found in this flow version", 404);
    if (node.data.nodeType === "loop" || node.data.nodeType === "loop-end") {
      return errorJson("Run-from-node is not supported for loop nodes", 422);
    }
    for (const loopNode of version.graph.nodes.filter(
      (item) => item.data.nodeType === "loop",
    )) {
      const plan = getLoopPlan(version.graph, loopNode.id);
      if (plan?.body.has(node.id) || plan?.endId === node.id) {
        return errorJson("Run-from-node is not supported inside a loop body", 422);
      }
    }
    const target = (body.target?.trim() || parent.target).trim();
    const { scope, definitions } = buildScopeForGraph(version.graph);
    const networkNodes = version.graph.nodes.filter(
      (node) => definitions.get(node.data.nodeType)?.requiresScope,
    );
    if (networkNodes.length > 0) {
      const decision = new ScopeGuard(scope.allow, scope.deny).check(target);
      if (!decision.allowed) {
        return errorJson(
          `Target is outside the approved scope (${decision.reason}); update the Scope Guard allowlist first`,
          422,
        );
      }
    }
    const newRun = createRun({
      flowId: parent.flowId,
      flowVersion: parent.flowVersion,
      flowName: flow.name,
      target,
      scope,
      config: {
        concurrency: Math.max(
          1,
          Math.min(32, Number(body.config?.concurrency ?? parent.config.concurrency)),
        ),
        timeoutSec: Math.max(
          30,
          Math.min(3600, Number(body.config?.timeoutSec ?? parent.config.timeoutSec)),
        ),
        passiveOnly: body.config?.passiveOnly ?? parent.config.passiveOnly,
        stopOnError: body.config?.stopOnError ?? parent.config.stopOnError,
      },
      parentRunId: parent.id,
      runFromNode: node.id,
    });
    addRunEvent(
      parent.id,
      "info",
      `Forked run-from-node at ${node.id} → ${newRun.id}`,
      node.id,
    );
    void startEngine(newRun.id, {
      memoizedRunId: parent.id,
      runFromNode: node.id,
    });
    return json({ run: newRun, scope }, 202);
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
