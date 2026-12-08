import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import {
  configuredDohUrl,
  configuredEgressPorts,
  configuredProxyPorts,
  dohResolve,
  isPublicEgressAddress,
  proxyToolArguments,
  startEgressProxy,
} from "../src/lib/server/egress-proxy";
import { ScopeGuard } from "../src/lib/scope";

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Server did not expose a TCP address"));
        return;
      }
      resolve(address.port);
    });
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

function proxyRequest(
  proxyUrl: string,
  targetUrl: string,
  authenticated = true,
): Promise<{ status: number; body: string; location?: string }> {
  const proxy = new URL(proxyUrl);
  const authorization = `Basic ${Buffer.from(
    `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
  ).toString("base64")}`;
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: proxy.hostname,
      port: Number(proxy.port),
      method: "GET",
      path: targetUrl,
      headers: authenticated ? { "proxy-authorization": authorization } : {},
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({
        status: response.statusCode ?? 0,
        body: Buffer.concat(chunks).toString("utf8"),
        location: response.headers.location,
      }));
    });
    request.once("error", reject);
    request.end();
  });
}

test("Egress port configuration is bounded and fail-closed", () => {
  assert.deepEqual([...configuredEgressPorts(undefined)], [80, 443, 8080, 8443]);
  assert.deepEqual([...configuredEgressPorts("443,8443")], [443, 8443]);
  assert.throws(() => configuredEgressPorts("0"), /between 1 and 65535/);
  assert.throws(() => configuredEgressPorts("443,not-a-port"), /between 1 and 65535/);
  assert.deepEqual(configuredProxyPorts(undefined), [18789, 18790, 18791, 18792]);
  assert.deepEqual(configuredProxyPorts("19000,19001"), [19000, 19001]);
  assert.throws(() => configuredProxyPorts("0"), /between 1 and 65535/);
});

test("Scanners that ignore proxy environment get an explicit proxy flag", () => {
  const url = "http://bountyflow:secret@172.18.0.1:18789";
  assert.deepEqual(
    proxyToolArguments("httpx", ["-u", "https://target.test"], url),
    ["-u", "https://target.test", "-proxy", url],
  );
  assert.deepEqual(proxyToolArguments("ffuf", ["-u", "https://target.test"], url), [
    "-u", "https://target.test", "-x", url,
  ]);
  assert.deepEqual(proxyToolArguments("gobuster", ["dir"], url), [
    "dir", "--proxy", url,
  ]);
  assert.deepEqual(proxyToolArguments("sqlmap", ["-u", "https://target.test"], url), [
    "-u", "https://target.test", `--proxy=${url}`,
  ]);
  assert.deepEqual(proxyToolArguments("curl", ["https://target.test"], url), [
    "https://target.test",
  ]);
  assert.deepEqual(
    proxyToolArguments("httpx", ["-u", "https://target.test", "-proxy", "http://old"], url),
    ["-u", "https://target.test", "-proxy", "http://old"],
  );
});

test("Egress address policy rejects private and special-use ranges", () => {
  for (const address of [
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "192.168.1.1",
    "100.100.100.100",
    "198.51.100.1",
    "::1",
    "fc00::1",
    "fe80::1",
    "2001:db8::1",
  ]) {
    assert.equal(isPublicEgressAddress(address), false, address);
  }
  assert.equal(isPublicEgressAddress("1.1.1.1"), true);
  assert.equal(isPublicEgressAddress("2606:4700:4700::1111"), true);
});

test("Authenticated proxy allows scoped destinations and denies auth, scope, and redirect escape", async () => {
  const target = http.createServer((request, response) => {
    if (request.url === "/redirect") {
      response.writeHead(302, { location: "http://outside.test/escape" }).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/plain" }).end("fixture-ok");
  });
  const targetPort = await listen(target);
  const session = await startEgressProxy(
    new ScopeGuard(["authorized.test"], []),
    {
      bindHost: "127.0.0.1",
      ports: [0],
      allowedPorts: new Set([targetPort, 80]),
      allowPrivateForTests: true,
      resolve: async () => [{ address: "127.0.0.1", family: 4 }],
    },
  );

  try {
    const allowed = await proxyRequest(
      session.proxyUrl,
      `http://authorized.test:${targetPort}/ok`,
    );
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body, "fixture-ok");

    const unauthenticated = await proxyRequest(
      session.proxyUrl,
      `http://authorized.test:${targetPort}/ok`,
      false,
    );
    assert.equal(unauthenticated.status, 407);

    const denied = await proxyRequest(session.proxyUrl, "http://outside.test/");
    assert.equal(denied.status, 403);
    assert.match(denied.body, /scope/i);

    const redirect = await proxyRequest(
      session.proxyUrl,
      `http://authorized.test:${targetPort}/redirect`,
    );
    assert.equal(redirect.status, 302);
    assert.equal(redirect.location, "http://outside.test/escape");
    const escaped = await proxyRequest(session.proxyUrl, redirect.location!);
    assert.equal(escaped.status, 403);
  } finally {
    await session.close();
    await close(target);
  }
});

function tunnelRequest(
  proxyUrl: string,
  authority: string,
  authenticated = true,
): Promise<{ status: number; socket: net.Socket }> {
  const proxy = new URL(proxyUrl);
  const authorization = `Basic ${Buffer.from(
    `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
  ).toString("base64")}`;
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(proxy.port), proxy.hostname, () => {
      const lines = [
        `CONNECT ${authority} HTTP/1.1`,
        `Host: ${authority}`,
      ];
      if (authenticated) lines.push(`Proxy-Authorization: ${authorization}`);
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    });
    let buffer = "";
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      if (!buffer.includes("\r\n\r\n")) return;
      socket.off("data", onData);
      resolve({ status: Number(buffer.split(" ")[1]), socket });
    };
    socket.on("data", onData);
    socket.once("error", reject);
  });
}

test("CONNECT tunnels scoped destinations and denies unauthenticated or out-of-scope tunnels", async () => {
  const echo = net.createServer((socket) => socket.pipe(socket));
  await new Promise<void>((resolve) => echo.listen(0, "127.0.0.1", resolve));
  const address = echo.address();
  assert.ok(address && typeof address !== "string");
  const session = await startEgressProxy(
    new ScopeGuard(["authorized.test"], []),
    {
      bindHost: "127.0.0.1",
      ports: [0],
      allowedPorts: new Set([address.port]),
      allowPrivateForTests: true,
      resolve: async () => [{ address: "127.0.0.1", family: 4 }],
    },
  );

  try {
    const tunnel = await tunnelRequest(
      session.proxyUrl,
      `authorized.test:${address.port}`,
    );
    assert.equal(tunnel.status, 200);
    const echoed = await new Promise<string>((resolve, reject) => {
      tunnel.socket.once("data", (chunk) => resolve(chunk.toString("utf8")));
      tunnel.socket.once("error", reject);
      tunnel.socket.write("ping");
    });
    assert.equal(echoed, "ping");
    tunnel.socket.destroy();

    const unauthenticated = await tunnelRequest(
      session.proxyUrl,
      `authorized.test:${address.port}`,
      false,
    );
    assert.equal(unauthenticated.status, 407);
    unauthenticated.socket.destroy();

    const denied = await tunnelRequest(session.proxyUrl, "outside.test:443");
    assert.equal(denied.status, 403);
    denied.socket.destroy();
  } finally {
    await session.close();
    await new Promise<void>((resolve) => echo.close(() => resolve()));
  }
});

test("Proxy rejects scoped hostnames resolving to private addresses in production mode", async () => {
  const session = await startEgressProxy(
    new ScopeGuard(["authorized.test"], []),
    {
      bindHost: "127.0.0.1",
      ports: [0],
      allowedPorts: new Set([80]),
      resolve: async () => [{ address: "127.0.0.1", family: 4 }],
    },
  );
  try {
    const response = await proxyRequest(session.proxyUrl, "http://authorized.test/");
    assert.equal(response.status, 403);
    assert.match(response.body, /non-public/i);
  } finally {
    await session.close();
  }
});

test("DNS-over-HTTPS configuration is optional and must use https", () => {
  assert.equal(configuredDohUrl(""), null);
  assert.equal(configuredDohUrl(undefined), null);
  assert.throws(
    () => configuredDohUrl("http://1.1.1.1/dns-query"),
    /must use https/,
  );
  assert.equal(
    configuredDohUrl("https://1.1.1.1/dns-query"),
    "https://1.1.1.1/dns-query",
  );
});

test("DNS-over-HTTPS resolver returns A and AAAA answers and ignores other records", async () => {
  const queries: string[] = [];
  const fakeFetch = async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    const type = url.searchParams.get("type");
    queries.push(type ?? "");
    const answer =
      type === "A"
        ? [
            { type: 5, data: "alias.example.com" },
            { type: 1, data: "93.184.215.14" },
          ]
        : [{ type: 28, data: "2606:2800:21f:cb07:6820:80da:af6b:8b2c" }];
    return new Response(JSON.stringify({ Answer: answer }), {
      status: 200,
      headers: { "content-type": "application/dns-json" },
    });
  };

  const addresses = await dohResolve(
    "example.com",
    "https://1.1.1.1/dns-query",
    fakeFetch as typeof fetch,
  );
  assert.deepEqual(addresses, [
    { address: "93.184.215.14", family: 4 },
    { address: "2606:2800:21f:cb07:6820:80da:af6b:8b2c", family: 6 },
  ]);
  assert.deepEqual(queries.sort(), ["A", "AAAA"]);
});

test("DNS-over-HTTPS resolver fails closed without usable answers", async () => {
  const fakeFetch = async () =>
    new Response(JSON.stringify({ Answer: [] }), { status: 200 });

  await assert.rejects(
    () =>
      dohResolve(
        "example.com",
        "https://1.1.1.1/dns-query",
        fakeFetch as typeof fetch,
      ),
    /returned no addresses/,
  );
});
