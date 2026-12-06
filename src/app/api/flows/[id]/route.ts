import { connection } from "next/server";
import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import {
  deleteFlow,
  getFlow,
  renameFlow,
  saveFlowVersion,
} from "@/lib/server/db";
import { buildDefinitions } from "@/lib/server/engine";
import { validateGraph } from "@/lib/graph";
import type { FlowGraph } from "@/lib/types";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  await connection();
  const { id } = await context.params;
  const flow = getFlow(id);
  if (!flow) return errorJson("Flow not found", 404);
  return json({ flow });
}

export async function PUT(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const flow = getFlow(id);
    if (!flow) return errorJson("Flow not found", 404);
    const body = await readJson<{
      graph?: FlowGraph;
      message?: string;
      name?: string;
      description?: string;
    }>(request);
    if (body.name || body.description !== undefined) {
      renameFlow(id, body.name ?? flow.name, body.description);
    }
    if (body.graph) {
      const definitions = buildDefinitions();
      const validation = validateGraph(
        body.graph,
        (type) => definitions.get(type),
      );
      if (!validation.ok) {
        return json(
          { error: validation.errors.join("; "), validation },
          422,
        );
      }
      const updated = saveFlowVersion(
        id,
        body.graph,
        body.message ?? "Saved from editor",
      );
      return json({ flow: updated, validation });
    }
    return json({ flow: getFlow(id) });
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const { id } = await context.params;
    deleteFlow(id);
    return json({ ok: true });
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
