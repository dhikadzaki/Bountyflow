import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import {
  addRunEvent,
  completeNodeRun,
  getAwaitingNodeRun,
  getRun,
  setRunApproval,
  updateRun,
} from "@/lib/server/db";
import { isRunActive, startEngine } from "@/lib/server/engine";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const run = getRun(id);
    if (!run) return errorJson("Run not found", 404);
    if (run.status !== "awaiting_approval") {
      return errorJson("Run is not awaiting approval", 409);
    }
    const body = await readJson<{
      nodeId?: string;
      decision?: "approved" | "rejected";
      note?: string;
    }>(request);
    if (!body.nodeId || !body.decision) {
      return errorJson("nodeId and decision are required", 422);
    }
    const approvals = setRunApproval(
      id,
      body.nodeId,
      body.decision,
      body.note ?? "",
    );
    addRunEvent(
      id,
      body.decision === "approved" ? "success" : "warn",
      `Human decision: ${body.decision}${body.note ? ` (${body.note})` : ""}`,
      body.nodeId,
    );
    if (body.decision === "rejected") {
      const pending = getAwaitingNodeRun(id, body.nodeId);
      if (pending) {
        completeNodeRun(pending.id, {
          status: "skipped",
          output: { rejected: true, note: body.note ?? "" },
        });
      }
      updateRun(id, {
        status: "cancelled",
        finishedAt: Date.now(),
        error: "Rejected by human at approval gate",
      });
      return json({ run: getRun(id), approvals });
    }
    if (!isRunActive(id)) {
      updateRun(id, { status: "queued" });
      void startEngine(id, { resume: true });
    }
    return json({ run: getRun(id), approvals });
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
