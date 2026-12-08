import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDockerArgs,
  getDockerRuntimeStatus,
  preflightDocker,
  type ProcessRunner,
  type ToolResult,
} from "../src/lib/server/toolrun";

function result(fields: Partial<ToolResult> = {}): ToolResult {
  return {
    binary: "docker",
    args: [],
    stdout: "",
    stderr: "",
    exitCode: 0,
    timedOut: false,
    truncated: false,
    durationMs: 1,
    ...fields,
  };
}

const unavailableRunner: ProcessRunner = async () =>
  result({ exitCode: null, error: "spawn docker ENOENT" });

test("Docker unavailable returns unavailable status without throwing", async () => {
  const status = await getDockerRuntimeStatus(unavailableRunner);
  assert.equal(status.available, false);
  assert.match(status.reason ?? "", /ENOENT|docker/i);
});

test("Docker preflight fails closed when Docker is unavailable", async () => {
  await assert.rejects(
    () => preflightDocker(unavailableRunner),
    /Docker runtime preflight failed/,
  );
});

test("Docker preflight requires a local tool image", async () => {
  const runner: ProcessRunner = async (_binary, args) => {
    if (args[0] === "version") return result({ stdout: "27.0.0" });
    if (args[0] === "image") return result({ exitCode: 1, stderr: "No such image" });
    return result();
  };
  const status = await getDockerRuntimeStatus(runner);
  assert.equal(status.available, false);
  assert.match(status.reason ?? "", /image unavailable/i);
});

test("Network workflow requires a dedicated network", async () => {
  const previous = process.env.BOUNTYFLOW_EGRESS_NETWORK;
  delete process.env.BOUNTYFLOW_EGRESS_NETWORK;
  try {
    const runner: ProcessRunner = async (_binary, args) => {
      if (args[0] === "version") return result({ stdout: "27.0.0" });
      if (args[0] === "image") return result({ stdout: "image" });
      return result();
    };
    const status = await getDockerRuntimeStatus(runner, { requireNetwork: true });
    assert.equal(status.available, false);
    assert.match(status.reason ?? "", /EGRESS_NETWORK/);
  } finally {
    if (previous === undefined) delete process.env.BOUNTYFLOW_EGRESS_NETWORK;
    else process.env.BOUNTYFLOW_EGRESS_NETWORK = previous;
  }
});

test("Bridge and host networks are rejected", async () => {
  const previous = process.env.BOUNTYFLOW_EGRESS_NETWORK;
  process.env.BOUNTYFLOW_EGRESS_NETWORK = "bridge";
  try {
    const runner: ProcessRunner = async (_binary, args) => {
      if (args[0] === "version") return result({ stdout: "27.0.0" });
      if (args[0] === "image") return result({ stdout: "image" });
      return result();
    };
    const status = await getDockerRuntimeStatus(runner, { requireNetwork: true });
    assert.equal(status.available, false);
    assert.match(status.reason ?? "", /Invalid|bridge|host/i);
  } finally {
    if (previous === undefined) delete process.env.BOUNTYFLOW_EGRESS_NETWORK;
    else process.env.BOUNTYFLOW_EGRESS_NETWORK = previous;
  }
});

test("Network preflight rejects a dedicated network without verified deny-external policy", async () => {
  const previous = process.env.BOUNTYFLOW_EGRESS_NETWORK;
  process.env.BOUNTYFLOW_EGRESS_NETWORK = "bountyflow-test";
  try {
    const runner: ProcessRunner = async (_binary, args) => {
      if (args[0] === "version") return result({ stdout: "27.0.0" });
      if (args[0] === "image") return result({ stdout: "image" });
      if (args[0] === "network") {
        return result({
          stdout: JSON.stringify({ Internal: false, Labels: {} }),
        });
      }
      return result();
    };
    const status = await getDockerRuntimeStatus(runner, { requireNetwork: true });
    assert.equal(status.available, false);
    assert.match(status.reason ?? "", /internal.*deny-external/i);
  } finally {
    if (previous === undefined) delete process.env.BOUNTYFLOW_EGRESS_NETWORK;
    else process.env.BOUNTYFLOW_EGRESS_NETWORK = previous;
  }
});

test("Network preflight accepts an internal deny-external network", async () => {
  const previous = process.env.BOUNTYFLOW_EGRESS_NETWORK;
  process.env.BOUNTYFLOW_EGRESS_NETWORK = "bountyflow-test";
  try {
    const runner: ProcessRunner = async (_binary, args) => {
      if (args[0] === "version") return result({ stdout: "27.0.0" });
      if (args[0] === "image") return result({ stdout: "image" });
      if (args[0] === "network") {
        return result({
          stdout: JSON.stringify({
            Internal: true,
            Labels: { "org.bountyflow.policy": "deny-external" },
          }),
        });
      }
      return result();
    };
    const status = await getDockerRuntimeStatus(runner, { requireNetwork: true });
    assert.equal(status.available, true);
    assert.equal(status.networkPolicy, "verified-deny-external");
  } finally {
    if (previous === undefined) delete process.env.BOUNTYFLOW_EGRESS_NETWORK;
    else process.env.BOUNTYFLOW_EGRESS_NETWORK = previous;
  }
});

test("Hardened container startup failure makes runtime unavailable", async () => {
  const runner: ProcessRunner = async (_binary, args) => {
    if (args[0] === "version") return result({ stdout: "27.0.0" });
    if (args[0] === "image") return result({ stdout: "image" });
    if (args[0] === "run") {
      return result({ exitCode: 126, stderr: "container startup denied" });
    }
    return result();
  };
  const status = await getDockerRuntimeStatus(runner);
  assert.equal(status.available, false);
  assert.match(status.reason ?? "", /startup denied/i);
});

test("Docker arguments enforce the baseline isolation profile", () => {
  const args = buildDockerArgs("tool", ["--version"], { network: "none" }, "bf-test");
  for (const expected of [
    "--rm",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--pids-limit=128",
    "--memory=512m",
    "--cpus=1",
    "--user=65534:65534",
  ]) {
    assert.ok(args.includes(expected), `missing ${expected}`);
  }
  assert.deepEqual(args.slice(-2), ["tool", "--version"]);
});

test("Docker environment accepts standard lowercase proxy variable names", () => {
  const args = buildDockerArgs(
    "tool",
    [],
    { env: { http_proxy: "http://proxy.internal:8080" } },
    "bf-test",
  );
  assert.ok(args.includes("http_proxy=http://proxy.internal:8080"));
  assert.throws(
    () => buildDockerArgs("tool", [], { env: { "BAD-NAME": "value" } }, "bf-test"),
    /Invalid container environment variable name/,
  );
});
