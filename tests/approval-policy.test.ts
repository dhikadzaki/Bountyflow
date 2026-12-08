import test from "node:test";
import assert from "node:assert/strict";
import { applyApprovalRejection } from "../src/lib/server/approval-policy";
import type { NodeRunRecord, RunStatus } from "../src/lib/types";

test("Approval rejection skips the pending gate and cancels the run", () => {
  const completed: unknown[] = [];
  const updates: { status: RunStatus; finishedAt: number; error: string }[] = [];
  const pending: NodeRunRecord = {
    id: "node-run",
    runId: "run",
    nodeId: "gate",
    nodeType: "hitl",
    iteration: 0,
    status: "awaiting_approval",
    input: null,
    output: null,
    params: {},
    stdout: null,
    stderr: null,
    exitCode: null,
    hash: null,
    prevHash: null,
    startedAt: 1,
    finishedAt: null,
    checkpoint: false,
  };

  applyApprovalRejection("run", "gate", "not authorized", {
    getAwaitingNodeRun: () => pending,
    completeNodeRun: (_id, input) => completed.push(input),
    updateRun: (_id, fields) => updates.push(fields),
  }, 1234);

  assert.deepEqual(completed, [
    { status: "skipped", output: { rejected: true, note: "not authorized" } },
  ]);
  assert.deepEqual(updates, [
    {
      status: "cancelled",
      finishedAt: 1234,
      error: "Rejected by human at approval gate",
    },
  ]);
});
