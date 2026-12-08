import test from "node:test";
import assert from "node:assert/strict";
import {
  saveEvidenceWithAdapter,
  type EvidenceStoreAdapter,
} from "../src/lib/server/http";
import {
  nodeCompletionHash,
  persistNodeCompletionAudit,
} from "../src/lib/server/audit";

test("Evidence registration failure removes the orphan file and fails closed", async () => {
  const calls: string[] = [];
  const store: EvidenceStoreAdapter = {
    mkdir: async () => { calls.push("mkdir"); },
    writeFile: async () => { calls.push("write"); },
    unlink: async () => { calls.push("unlink"); },
    register: () => {
      calls.push("register");
      throw new Error("database unavailable");
    },
  };

  await assert.rejects(
    () => saveEvidenceWithAdapter("/evidence", "run", "node", "proof.json", "{}", store),
    /database unavailable/,
  );
  assert.deepEqual(calls, ["mkdir", "write", "register", "unlink"]);
});

const auditInput = {
  previousHash: null,
  runId: "run",
  nodeId: "node",
  nodeType: "output",
  iteration: 0,
  status: "completed",
  input: { value: 1 },
  output: { saved: true },
  stdout: "",
  stderr: "",
  exitCode: 0,
  startedAt: 10,
  finishedAt: 20,
};

test("Audit persistence failure is propagated", () => {
  assert.throws(
    () => persistNodeCompletionAudit(auditInput, () => {
      throw new Error("audit write failed");
    }),
    /audit write failed/,
  );
});

test("Audit content changes produce a different hash", () => {
  const original = nodeCompletionHash(auditInput);
  const tampered = nodeCompletionHash({
    ...auditInput,
    output: { saved: false },
  });
  assert.notEqual(original, tampered);
});
