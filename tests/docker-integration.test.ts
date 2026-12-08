import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  commandsAvailable,
  getDockerRuntimeStatus,
  runTool,
} from "../src/lib/server/toolrun";
import { startEgressProxy } from "../src/lib/server/egress-proxy";
import { ScopeGuard } from "../src/lib/scope";

const integration = process.env.BOUNTYFLOW_DOCKER_INTEGRATION === "1"
  ? test
  : test.skip;

integration("Docker runtime reaches only the controlled internal target and cleans up timeouts", async () => {
  const image = process.env.BOUNTYFLOW_TOOL_IMAGE;
  const network = process.env.BOUNTYFLOW_EGRESS_NETWORK;
  assert.ok(image, "BOUNTYFLOW_TOOL_IMAGE is required");
  assert.ok(network, "BOUNTYFLOW_EGRESS_NETWORK is required");

  const details = JSON.parse(
    execFileSync(
      "docker",
      ["network", "inspect", "--format={{json .}}", network],
      { encoding: "utf8" },
    ).trim(),
  ) as { Internal?: boolean; Labels?: Record<string, string> };
  assert.equal(details.Internal, true);
  assert.equal(details.Labels?.["org.bountyflow.policy"], "deny-external");

  const fixture = `bountyflow-fixture-${process.pid}`;
  execFileSync("docker", [
    "run", "-d", "--rm", "--name", fixture,
    "--network", network, image,
    "python3", "-m", "http.server", "8080",
  ]);

  try {
    const status = await getDockerRuntimeStatus(undefined, { requireNetwork: true });
    assert.equal(status.available, true, status.reason ?? "runtime unavailable");
    assert.equal(status.networkPolicy, "verified-deny-external");

    const tools = await commandsAvailable(["subfinder", "amass"]);
    assert.deepEqual([...tools], ["subfinder", "amass"]);

    const allowed = await runTool(
      "curl",
      ["--fail", "--silent", `http://${fixture}:8080/`],
      { network, timeoutMs: 10_000 },
    );
    assert.equal(allowed.exitCode, 0, allowed.stderr);

    const denied = await runTool(
      "/bin/bash",
      ["-lc", "exec 3<>/dev/tcp/1.1.1.1/80"],
      { network, timeoutMs: 5_000 },
    );
    assert.notEqual(denied.exitCode, 0);
    assert.match(denied.stderr, /Network is unreachable|timed out/i);

    const timedOut = await runTool("sleep", ["30"], {
      network,
      timeoutMs: 200,
    });
    assert.equal(timedOut.timedOut, true);

    const leftovers = execFileSync(
      "docker",
      ["ps", "--filter", "name=bountyflow-", "--format={{.Names}}"],
      { encoding: "utf8" },
    ).split(/\r?\n/).filter(Boolean);
    assert.deepEqual(leftovers.filter((name) => name !== fixture && name !== "bountyflow-target-fixture"), []);
  } finally {
    execFileSync("docker", ["rm", "-f", fixture], { stdio: "ignore" });
  }
});

integration("Egress proxy is reachable from the isolated network and enforces authentication and scope", async () => {
  const image = process.env.BOUNTYFLOW_TOOL_IMAGE;
  const network = process.env.BOUNTYFLOW_EGRESS_NETWORK;
  assert.ok(image, "BOUNTYFLOW_TOOL_IMAGE is required");
  assert.ok(network, "BOUNTYFLOW_EGRESS_NETWORK is required");

  const fixture = `bountyflow-proxy-fixture-${process.pid}`;
  execFileSync("docker", [
    "run", "-d", "--rm", "--name", fixture,
    "--network", network, image,
    "python3", "-m", "http.server", "8080",
  ]);

  let session: Awaited<ReturnType<typeof startEgressProxy>> | null = null;
  try {
    const fixtureIp = execFileSync(
      "docker",
      [
        "inspect",
        "--format",
        `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`,
        fixture,
      ],
      { encoding: "utf8" },
    ).trim();
    assert.ok(fixtureIp, "fixture container must have an address on the isolated network");

    session = await startEgressProxy(new ScopeGuard([fixtureIp], []), {
      allowedPorts: new Set([8080]),
      allowPrivateForTests: true,
    });
    const proxy = new URL(session.proxyUrl);

    const allowed = await runTool(
      "curl",
      ["--silent", "--show-error", "--max-time", "10", `http://${fixtureIp}:8080/`],
      { env: session.environment, network, timeoutMs: 20_000 },
    );
    assert.equal(allowed.exitCode, 0, allowed.stderr);

    const denied = await runTool(
      "curl",
      [
        "--silent", "--output", "/dev/null", "--write-out", "%{http_code}",
        "--max-time", "10", "http://outside.test/",
      ],
      { env: session.environment, network, timeoutMs: 20_000 },
    );
    assert.equal(denied.stdout.trim(), "403");

    const noAuthEnvironment: Record<string, string> = {};
    const noAuthUrl = `http://${proxy.host}/`;
    for (const key of [
      "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY",
      "http_proxy", "https_proxy", "all_proxy",
    ]) {
      noAuthEnvironment[key] = noAuthUrl;
    }
    noAuthEnvironment.NO_PROXY = "";
    noAuthEnvironment.no_proxy = "";

    const unauthenticated = await runTool(
      "curl",
      [
        "--silent", "--output", "/dev/null", "--write-out", "%{http_code}",
        "--max-time", "10", `http://${fixtureIp}:8080/`,
      ],
      { env: noAuthEnvironment, network, timeoutMs: 20_000 },
    );
    assert.equal(unauthenticated.stdout.trim(), "407");
  } finally {
    await session?.close();
    execFileSync("docker", ["rm", "-f", fixture], { stdio: "ignore" });
  }
});
