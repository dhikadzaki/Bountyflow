import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import {
  deleteCustomTool,
  listCustomTools,
  upsertCustomTool,
} from "@/lib/server/db";
import type { CustomToolRecord, ParamDef, PortDef } from "@/lib/types";

type Context = { params: Promise<{ id: string }> };

interface ToolInput {
  name?: string;
  description?: string;
  category?: string;
  icon?: string;
  inputs?: PortDef[];
  outputs?: PortDef[];
  params?: ParamDef[];
  command?: string;
  language?: "bash" | "python";
  parser?: CustomToolRecord["parser"];
}

export async function PUT(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const existing = listCustomTools().find((tool) => tool.id === id);
    if (!existing) return errorJson("Custom tool not found", 404);
    const body = await readJson<ToolInput>(request);
    const tool = upsertCustomTool({
      id,
      name: body.name?.trim() || existing.name,
      description: body.description ?? existing.description,
      category: body.category || existing.category,
      icon: body.icon || existing.icon,
      inputs: Array.isArray(body.inputs) ? body.inputs : existing.inputs,
      outputs:
        Array.isArray(body.outputs) && body.outputs.length > 0
          ? body.outputs
          : existing.outputs,
      params: Array.isArray(body.params) ? body.params : existing.params,
      command: body.command?.trim() || existing.command,
      language: body.language ?? existing.language,
      parser: body.parser ?? existing.parser,
    });
    return json({ tool });
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const { id } = await context.params;
    deleteCustomTool(id);
    return json({ ok: true });
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
