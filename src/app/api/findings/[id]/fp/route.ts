import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import { markFindingFalsePositive } from "@/lib/server/db";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const body = await readJson<{ note?: string }>(request).catch(() => ({
      note: "",
    }));
    const finding = markFindingFalsePositive(id, body.note ?? "");
    if (!finding) return errorJson("Finding not found", 404);
    return json({ finding });
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
