import { errorJson, json, messageOf } from "@/lib/server/api";
import { addRunEvent, getRun, updateRun } from "@/lib/server/db";
import { cancelRun, isRunActive } from "@/lib/server/engine";

type Context = { params: Promise<{ id: string }> };

export async function POST(_request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const run = getRun(id);
    if (!run) return errorJson("Run not found", 404);
    if (
      ["completed", "cancelled", "failed", "completed_with_errors"].includes(
        run.status,
      )
    ) {
      return json({ run });
    }
    if (isRunActive(id)) {
      cancelRun(id);
      addRunEvent(id, "warn", "Cancellation requested by user.");
    } else {
      updateRun(id, {
        status: "cancelled",
        finishedAt: Date.now(),
        error: "Cancelled by user",
      });
      addRunEvent(id, "warn", "Run cancelled by user.");
    }
    return json({ run: getRun(id) });
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
