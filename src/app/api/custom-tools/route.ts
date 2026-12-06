import { connection } from "next/server";
import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import { listCustomTools, upsertCustomTool } from "@/lib/server/db";
import type { CustomToolRecord, ParamDef, PortDef } from "@/lib/types";

interface ToolInput {
  id?: string;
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

export async function GET() {
  await connection();
  return json({ tools: listCustomTools() });
}

export async function POST(request: Request) {
  try {
    const body = await readJson<ToolInput>(request);
    if (!body.name?.trim()) return errorJson("name is required", 422);
    if (!body.command?.trim()) return errorJson("command is required", 422);
    const outputs = Array.isArray(body.outputs) ? body.outputs : [];
    if (outputs.length === 0) {
      return errorJson("At least one output port is required", 422);
    }
    if (body.parser?.mode === "regex" && !body.parser.regex) {
      return errorJson("Regex parser requires a regex pattern", 422);
    }
    const tool = upsertCustomTool({
      id: body.id,
      name: body.name.trim(),
      description: body.description ?? "",
      category: body.category || "Custom",
      icon: body.icon || "Wrench",
      inputs: Array.isArray(body.inputs) ? body.inputs : [],
      outputs,
      params: Array.isArray(body.params) ? body.params : [],
      command: body.command,
      language: body.language === "python" ? "python" : "bash",
      parser: body.parser ?? { mode: "lines" },
    });
    return json({ tool }, 201);
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
