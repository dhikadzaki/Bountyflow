import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import { createFlow, getTemplate } from "@/lib/server/db";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const template = getTemplate(id);
    if (!template) return errorJson("Template not found", 404);
    const body = await readJson<{ name?: string; description?: string }>(
      request,
    ).catch(() => ({ name: undefined, description: undefined }));
    const flow = createFlow({
      name: body.name?.trim() || `${template.name} (copy)`,
      description: body.description ?? template.description,
      graph: template.graph,
      message: `Forked from template ${template.id}`,
    });
    return json({ flow }, 201);
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
