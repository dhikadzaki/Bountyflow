import test from "node:test";
import assert from "node:assert/strict";
import { parseRunConfig } from "../src/lib/server/runtime-policy";

test("Run config accepts bounded explicit values", () => {
  assert.deepEqual(
    parseRunConfig({
      concurrency: 8,
      timeoutSec: 300,
      passiveOnly: true,
      stopOnError: false,
    }),
    {
      concurrency: 8,
      timeoutSec: 300,
      passiveOnly: true,
      stopOnError: false,
    },
  );
});

test("Invalid runtime configuration is rejected", () => {
  assert.throws(() => parseRunConfig({ concurrency: Number.NaN }), /concurrency/);
  assert.throws(() => parseRunConfig({ concurrency: 0 }), /concurrency/);
  assert.throws(() => parseRunConfig({ timeoutSec: 10 }), /timeoutSec/);
  assert.throws(
    () => parseRunConfig({ passiveOnly: "true" as unknown as boolean }),
    /passiveOnly/,
  );
});
