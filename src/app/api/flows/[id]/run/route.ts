import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import {
  createRun,
  getFlow,
  getFlowVersion,
} from "@/lib/server/db";
import {
  buildScopeForGraph,
  startEngine,
} from "@/lib/server/engine";
import { validateGraph } from "@/lib/graph";
import { parseScopeLines, ScopeGuard } from "@/lib/scope";
import type { RunConfig } from "@/lib/types";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const flow = getFlow(id);
    if (!flow) return errorJson("Flow not found", 404);
    const body = await readJson<{
      target?: string;
      config?: Partial<RunConfig>;
      version?: number;
    }>(request);
    const versionNumber = body.version ?? flow.version;
    const version = getFlowVersion(id, versionNumber);
    if (!version) return errorJson("Flow version not found", 404);
    const graph = version.graph;

    const targetInput = graph.nodes.find(
      (node) => node.data.nodeType === "target-input",
    );
    const fallbackTarget = String(
      targetInput?.data.params.targets ?? "",
    ).split(/[\n,]/)[0];
    const target = (body.target?.trim() || fallbackTarget || "").trim();
    if (!target) {
      return errorJson("Target is required (target-input node or run override)", 422);
    }

    const { scope, definitions } = buildScopeForGraph(graph);
    const validation = validateGraph(graph, (type) => definitions.get(type));
    if (!validation.ok) {
      return json({ error: validation.errors.join("; "), validation }, 422);
    }
    if (parseScopeLines(target).length === 0) {
      return errorJson("Invalid target", 422);
    }
    const networkNodes = graph.nodes.filter(
      (node) => definitions.get(node.data.nodeType)?.requiresScope,
    );
    if (networkNodes.length > 0 && scope.allow.length === 0) {
      return errorJson(
        "Scope Guard allowlist is empty; add an approved host before running network nodes",
        422,
      );
    }
    if (networkNodes.length > 0) {
      const decision = new ScopeGuard(scope.allow, scope.deny).check(target);
      if (!decision.allowed) {
        return errorJson(
          `Target is outside the approved scope (${decision.reason}); update the Scope Guard allowlist first`,
          422,
        );
      }
    }

    const config: RunConfig = {
      concurrency: Math.max(1, Math.min(32, Number(body.config?.concurrency ?? 4))),
      timeoutSec: Math.max(30, Math.min(3600, Number(body.config?.timeoutSec ?? 900))),
      passiveOnly: body.config?.passiveOnly === true,
      stopOnError: body.config?.stopOnError === true,
    };

    const run = createRun({
      flowId: id,
      flowVersion: versionNumber,
      flowName: flow.name,
      target,
      scope,
      config,
    });

    void startEngine(run.id, {});

    return json(
      {
        run,
        scope,
        warnings: validation.warnings,
      },
      202,
    );
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
