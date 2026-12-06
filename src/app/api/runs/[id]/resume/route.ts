import { errorJson, json, messageOf } from "@/lib/server/api";
import { getRun, updateRun } from "@/lib/server/db";
import { isRunActive, startEngine } from "@/lib/server/engine";

type Context = { params: Promise<{ id: string }> };

export async function POST(_request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const run = getRun(id);
    if (!run) return errorJson("Run not found", 404);
    if (isRunActive(id) || run.status === "running") {
      return errorJson("Run is already active", 409);
    }
    if (["completed"].includes(run.status)) {
      return errorJson("Run already completed", 409);
    }
    updateRun(id, { status: "queued", finishedAt: null, error: null });
    void startEngine(id, { resume: true });
    return json({ run: getRun(id) }, 202);
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
