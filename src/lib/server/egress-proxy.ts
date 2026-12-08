import crypto from "node:crypto";
import { execFile } from "node:child_process";
import dns from "node:dns/promises";
import http from "node:http";
import net, { isIP } from "node:net";
import type { Socket } from "node:net";
import { ipInCidr, ScopeGuard } from "../scope";
import { egressNetwork } from "./toolrun";

const MAX_REQUEST_BODY = 10 * 1024 * 1024;
const DEFAULT_PORTS = [80, 443, 8080, 8443];
const DEFAULT_PROXY_PORTS = [18789, 18790, 18791, 18792];

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type EgressResolver = (hostname: string) => Promise<ResolvedAddress[]>;

export interface EgressProxyOptions {
  bindHost?: string;
  resolve?: EgressResolver;
  allowedPorts?: Set<number>;
  allowPrivateForTests?: boolean;
  ports?: number[];
}

export interface EgressSession {
  proxyUrl: string;
  environment: Record<string, string>;
  policyId: string;
  close: () => Promise<void>;
}

function dockerNetworkGateway(network: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "docker",
      [
        "network",
        "inspect",
        "--format={{(index .IPAM.Config 0).Gateway}}",
        network,
      ],
      { timeout: 15_000 },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              `Could not inspect Docker egress gateway: ${stderr.trim() || error.message}`,
            ),
          );
          return;
        }
        const gateway = stdout.trim();
        if (!gateway || isIP(gateway) === 0) {
          reject(new Error("Docker egress network has no valid gateway address"));
          return;
        }
        resolve(gateway);
      },
    );
  });
}

export function configuredEgressPorts(
  value = process.env.BOUNTYFLOW_EGRESS_PORTS,
): Set<number> {
  if (!value?.trim()) return new Set(DEFAULT_PORTS);
  const ports = value.split(",").map((part) => Number(part.trim()));
  if (
    ports.length === 0 ||
    ports.length > 32 ||
    ports.some((port) => !Number.isInteger(port) || port < 1 || port > 65_535)
  ) {
    throw new Error(
      "BOUNTYFLOW_EGRESS_PORTS must contain 1-32 comma-separated ports between 1 and 65535",
    );
  }
  return new Set(ports);
}

const PROXY_TOOL_FLAGS: Record<string, string> = {
  httpx: "-proxy",
  nuclei: "-proxy",
  katana: "-proxy",
  ffuf: "-x",
  gobuster: "--proxy",
  gau: "-p",
  subfinder: "-proxy",
  sqlmap: "--proxy=",
};

export function proxyToolArguments(
  binary: string,
  args: string[],
  proxyUrl: string,
): string[] {
  const flag = PROXY_TOOL_FLAGS[binary];
  if (!flag) return args;
  if (args.some((arg) => arg === flag || arg.startsWith(flag))) return args;
  return flag.endsWith("=")
    ? [...args, `${flag}${proxyUrl}`]
    : [...args, flag, proxyUrl];
}

export function configuredProxyPorts(
  value = process.env.BOUNTYFLOW_EGRESS_PROXY_PORTS,
): number[] {
  if (!value?.trim()) return [...DEFAULT_PROXY_PORTS];
  const ports = value.split(",").map((part) => Number(part.trim()));
  if (
    ports.length === 0 ||
    ports.length > 32 ||
    ports.some((port) => !Number.isInteger(port) || port < 1 || port > 65_535)
  ) {
    throw new Error(
      "BOUNTYFLOW_EGRESS_PROXY_PORTS must contain 1-32 comma-separated ports between 1 and 65535",
    );
  }
  return ports;
}

function ipv6ToBigInt(input: string): bigint | null {
  let address = input.toLowerCase();
  const zone = address.indexOf("%");
  if (zone !== -1) address = address.slice(0, zone);
  const embedded = address.match(/^(.*:)((?:\d{1,3}\.){3}\d{1,3})$/);
  if (embedded) {
    const octets = embedded[2].split(".").map(Number);
    if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
      return null;
    }
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    address = `${embedded[1]}${high}:${low}`;
  }
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) => (part ? part.split(":") : []);
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  if (halves.length === 1 && head.length !== 8) return null;
  if (halves.length === 2 && head.length + tail.length >= 8) return null;
  const groups = [
    ...head,
    ...new Array(8 - head.length - tail.length).fill("0"),
    ...tail,
  ];
  let result = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    result = (result << 16n) + BigInt(`0x${group}`);
  }
  return result;
}

function ipv6InPrefix(value: bigint, prefix: string, bits: number): boolean {
  const base = ipv6ToBigInt(prefix);
  if (base === null || bits < 0 || bits > 128) return false;
  const shift = BigInt(128 - bits);
  return value >> shift === base >> shift;
}

export function isPublicEgressAddress(addressRaw: string): boolean {
  const address = addressRaw.toLowerCase().replace(/^\[|\]$/g, "");
  const family = isIP(address);
  if (family === 4) {
    return ![
      "0.0.0.0/8",
      "10.0.0.0/8",
      "100.64.0.0/10",
      "127.0.0.0/8",
      "169.254.0.0/16",
      "172.16.0.0/12",
      "192.0.0.0/24",
      "192.0.2.0/24",
      "192.88.99.0/24",
      "192.168.0.0/16",
      "198.18.0.0/15",
      "198.51.100.0/24",
      "203.0.113.0/24",
      "224.0.0.0/4",
      "240.0.0.0/4",
    ].some((cidr) => ipInCidr(address, cidr));
  }
  if (family === 6) {
    const value = ipv6ToBigInt(address);
    if (value === null) return false;
    // Only 2000::/3 globally routable unicast is considered, minus special-use
    // blocks for documentation, Teredo, benchmarking, and ORCHID.
    if (!ipv6InPrefix(value, "2000::", 3)) return false;
    const specialUse: Array<[string, number]> = [
      ["2001::", 32],
      ["2001:2::", 48],
      ["2001:10::", 28],
      ["2001:20::", 28],
      ["2001:db8::", 32],
      ["3fff::", 20],
    ];
    return !specialUse.some(([prefix, bits]) => ipv6InPrefix(value, prefix, bits));
  }
  return false;
}

function parseAuthority(authority: string): { hostname: string; port: number } {
  let target: URL;
  try {
    target = new URL(`http://${authority}`);
  } catch {
    throw new Error("Malformed proxy destination");
  }
  const hostname = target.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const port = Number(target.port || 443);
  if (!hostname || !Number.isInteger(port)) {
    throw new Error("Malformed proxy destination");
  }
  return { hostname, port };
}

async function defaultResolver(hostname: string): Promise<ResolvedAddress[]> {
  if (isIP(hostname)) {
    return [{ address: hostname, family: isIP(hostname) }];
  }
  return dns.lookup(hostname, { all: true, verbatim: true });
}

export function configuredDohUrl(
  value = process.env.BOUNTYFLOW_EGRESS_DOH_URL,
): string | null {
  if (!value?.trim()) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("BOUNTYFLOW_EGRESS_DOH_URL must be a valid https URL");
  }
  if (url.protocol !== "https:") {
    throw new Error("BOUNTYFLOW_EGRESS_DOH_URL must use https");
  }
  return url.toString();
}

interface DohAnswer {
  type?: number;
  data?: string;
}

export async function dohResolve(
  hostname: string,
  endpoint: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ResolvedAddress[]> {
  const literal = isIP(hostname);
  if (literal) return [{ address: hostname, family: literal }];
  const query = async (type: "A" | "AAAA"): Promise<ResolvedAddress[]> => {
    const url = new URL(endpoint);
    url.searchParams.set("name", hostname);
    url.searchParams.set("type", type);
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new Error("DNS-over-HTTPS timeout")),
      5_000,
    );
    try {
      const response = await fetchImpl(url, {
        headers: { accept: "application/dns-json" },
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(
          `DNS-over-HTTPS ${type} query for ${hostname} failed with status ${response.status}`,
        );
      }
      const body = (await response.json()) as { Answer?: DohAnswer[] };
      const wanted = type === "A" ? 4 : 6;
      return (body.Answer ?? []).flatMap((answer) => {
        if (
          answer.type !== (type === "A" ? 1 : 28) ||
          typeof answer.data !== "string"
        ) {
          return [];
        }
        const family = isIP(answer.data);
        return family === wanted ? [{ address: answer.data, family }] : [];
      });
    } finally {
      clearTimeout(timer);
    }
  };
  const [ipv4, ipv6] = await Promise.allSettled([query("A"), query("AAAA")]);
  const addresses = [
    ...(ipv4.status === "fulfilled" ? ipv4.value : []),
    ...(ipv6.status === "fulfilled" ? ipv6.value : []),
  ];
  if (addresses.length === 0) {
    const failure =
      ipv4.status === "rejected"
        ? ipv4.reason
        : ipv6.status === "rejected"
          ? ipv6.reason
          : null;
    const reason =
      failure instanceof Error ? `: ${failure.message}` : "";
    throw new Error(`DNS-over-HTTPS returned no addresses for ${hostname}${reason}`);
  }
  return addresses;
}

function configuredResolver(): EgressResolver {
  const endpoint = configuredDohUrl();
  if (!endpoint) return defaultResolver;
  return (hostname) => dohResolve(hostname, endpoint);
}

async function authorizeDestination(
  scope: ScopeGuard,
  hostname: string,
  port: number,
  allowedPorts: Set<number>,
  resolve: EgressResolver,
  allowPrivateForTests: boolean,
): Promise<ResolvedAddress> {
  const decision = scope.check(hostname);
  if (!decision.allowed) {
    throw new Error(`Destination denied by scope: ${hostname} (${decision.reason})`);
  }
  if (!allowedPorts.has(port)) {
    throw new Error(`Destination port denied by policy: ${port}`);
  }
  const addresses = await resolve(hostname);
  const unique = [
    ...new Map(addresses.map((item) => [item.address, item])).values(),
  ].slice(0, 16);
  if (unique.length === 0) throw new Error(`DNS returned no addresses for ${hostname}`);
  if (
    !allowPrivateForTests &&
    unique.some((item) => !isPublicEgressAddress(item.address))
  ) {
    throw new Error(`DNS returned a non-public address for ${hostname}`);
  }
  return unique[0];
}

function proxyAuthenticated(header: string | undefined, expected: string): boolean {
  if (!header) return false;
  const actual = Buffer.from(header);
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted);
}

export async function startEgressProxy(
  scope: ScopeGuard,
  options: EgressProxyOptions = {},
): Promise<EgressSession> {
  if (scope.allow.length === 0) {
    throw new Error("Cannot start egress proxy with an empty scope allowlist");
  }
  const allowedPorts = options.allowedPorts ?? configuredEgressPorts();
  const resolve = options.resolve ?? configuredResolver();
  const allowPrivateForTests = options.allowPrivateForTests === true;
  const bindHost = options.bindHost ?? await dockerNetworkGateway(egressNetwork());
  const username = "bountyflow";
  const password = crypto.randomBytes(32).toString("base64url");
  const expectedAuth = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const sockets = new Set<Socket>();

  const server = http.createServer((request, response) => {
    void (async () => {
      if (!proxyAuthenticated(request.headers["proxy-authorization"], expectedAuth)) {
        response.writeHead(407, { "proxy-authenticate": 'Basic realm="BountyFlow"' });
        response.end("Proxy authentication required");
        return;
      }
      let target: URL;
      try {
        target = new URL(request.url ?? "");
      } catch {
        response.writeHead(400).end("Absolute HTTP URL required");
        return;
      }
      if (target.protocol !== "http:" || target.username || target.password) {
        response.writeHead(400).end("Unsupported proxy request");
        return;
      }
      const port = Number(target.port || 80);
      const destination = await authorizeDestination(
        scope,
        target.hostname,
        port,
        allowedPorts,
        resolve,
        allowPrivateForTests,
      );
      const contentLength = Number(request.headers["content-length"] ?? 0);
      if (contentLength > MAX_REQUEST_BODY) {
        response.writeHead(413).end("Request body too large");
        return;
      }
      const headers: http.OutgoingHttpHeaders = {
        ...request.headers,
        host: target.host,
      };
      delete headers["proxy-authorization"];
      delete headers["proxy-connection"];
      let received = 0;
      request.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > MAX_REQUEST_BODY) request.destroy();
      });
      const upstream = http.request({
        host: destination.address,
        family: destination.family,
        port,
        method: request.method,
        path: `${target.pathname}${target.search}`,
        headers,
        timeout: 30_000,
      }, (upstreamResponse) => {
        response.writeHead(
          upstreamResponse.statusCode ?? 502,
          upstreamResponse.statusMessage,
          upstreamResponse.headers,
        );
        upstreamResponse.on("error", () => response.destroy());
        upstreamResponse.pipe(response);
      });
      request.on("error", () => upstream.destroy());
      response.on("error", () => upstream.destroy());
      upstream.on("timeout", () => upstream.destroy(new Error("Upstream timeout")));
      upstream.on("error", () => {
        if (!response.headersSent) response.writeHead(502);
        response.end("Egress connection failed");
      });
      request.pipe(upstream);
    })().catch((error) => {
      if (!response.headersSent) response.writeHead(403);
      response.end(error instanceof Error ? error.message : "Egress denied");
    });
  });

  server.on("connect", (request, clientSocket, head) => {
    void (async () => {
      if (!proxyAuthenticated(request.headers["proxy-authorization"], expectedAuth)) {
        clientSocket.end(
          'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="BountyFlow"\r\n\r\n',
        );
        return;
      }
      const { hostname, port } = parseAuthority(request.url ?? "");
      const destination = await authorizeDestination(
        scope,
        hostname,
        port,
        allowedPorts,
        resolve,
        allowPrivateForTests,
      );
      const upstream = net.connect({
        host: destination.address,
        family: destination.family,
        port,
      });
      sockets.add(upstream);
      clientSocket.on("error", () => upstream.destroy());
      upstream.once("connect", () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) upstream.write(head);
        clientSocket.pipe(upstream);
        upstream.pipe(clientSocket);
      });
      upstream.setTimeout(120_000, () => upstream.destroy());
      upstream.once("error", () => clientSocket.destroy());
      upstream.once("close", () => sockets.delete(upstream));
    })().catch((error) => {
      clientSocket.end(
        `HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n${error instanceof Error ? error.message : "Egress denied"}`,
      );
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => sockets.delete(socket));
  });
  server.maxConnections = 128;

  const ports = options.ports ?? configuredProxyPorts();
  let listenPort: number | null = null;
  for (const port of ports) {
    try {
      await new Promise<void>((resolveListen, reject) => {
        const onError = (error: Error) => {
          server.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.off("error", onError);
          resolveListen();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, bindHost);
      });
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Egress proxy did not expose a TCP address");
      }
      listenPort = address.port;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    }
  }
  if (listenPort === null) {
    throw new Error(
      `Egress proxy could not bind any configured port (${ports.join(", ")})`,
    );
  }
  const proxyUrl = `http://${username}:${password}@${bindHost}:${listenPort}`;
  const policyId = crypto.createHash("sha256").update(JSON.stringify({
    allow: scope.allow,
    deny: scope.deny,
    ports: [...allowedPorts].sort((a, b) => a - b),
  })).digest("hex");
  let closed = false;

  return {
    proxyUrl,
    environment: {
      HTTP_PROXY: proxyUrl,
      HTTPS_PROXY: proxyUrl,
      ALL_PROXY: proxyUrl,
      NO_PROXY: "",
      http_proxy: proxyUrl,
      https_proxy: proxyUrl,
      all_proxy: proxyUrl,
      no_proxy: "",
    },
    policyId,
    close: async () => {
      if (closed) return;
      closed = true;
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolveClose, reject) => {
        server.close((error) => error ? reject(error) : resolveClose());
      });
    },
  };
}
