import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

test("Persisted node completions verify against the audit chain", async () => {
  process.env.BB_DATA_DIR = mkdtempSync(path.join(tmpdir(), "bb-audit-chain-"));
  const db = await import("../src/lib/server/db");
  const { nodeCompletionHash } = await import("../src/lib/server/audit");
  const { verifyAuditChain } = await import("../src/lib/server/engine");

  const runId = "run-audit-chain";
  const input = { target: "example.com" };
  const output = { out: { saved: true } };
  const started = db.startNodeRun({
    runId,
    nodeId: "node-1",
    nodeType: "output",
    input,
    params: {},
  });
  const finishedAt = started.startedAt + 5;
  const hash = nodeCompletionHash({
    previousHash: null,
    runId,
    nodeId: "node-1",
    nodeType: "output",
    iteration: 0,
    status: "completed",
    input,
    output,
    stdout: "",
    stderr: "",
    exitCode: 0,
    startedAt: started.startedAt,
    finishedAt,
  });
  db.completeNodeRun(started.id, {
    status: "completed",
    output,
    stdout: "",
    stderr: "",
    exitCode: 0,
    hash,
    prevHash: null,
    checkpoint: true,
    finishedAt,
  });

  assert.deepEqual(verifyAuditChain(runId), {
    valid: true,
    checked: 1,
    brokenAt: null,
  });
});
