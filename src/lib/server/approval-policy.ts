import type { NodeRunRecord, RunStatus } from "../types";

export interface ApprovalRejectionStore {
  getAwaitingNodeRun: (runId: string, nodeId: string) => NodeRunRecord | null;
  completeNodeRun: (
    nodeRunId: string,
    input: { status: NodeRunRecord["status"]; output: unknown },
  ) => void;
  updateRun: (
    runId: string,
    fields: { status: RunStatus; finishedAt: number; error: string },
  ) => void;
}

export function applyApprovalRejection(
  runId: string,
  nodeId: string,
  note: string,
  store: ApprovalRejectionStore,
  now = Date.now(),
): void {
  const pending = store.getAwaitingNodeRun(runId, nodeId);
  if (pending) {
    store.completeNodeRun(pending.id, {
      status: "skipped",
      output: { rejected: true, note },
    });
  }
  store.updateRun(runId, {
    status: "cancelled",
    finishedAt: now,
    error: "Rejected by human at approval gate",
  });
}
