import crypto from "node:crypto";
import type { ExecContext, NodeExecutor } from "./exec-types";
import { coerceForPort, flatten, itemUrl } from "../graph";
import { extractHost, isPrivateIp, isIPv4 } from "../scope";
import {
  bodySimilarity,
  extractTitle,
  extractUrlsFromText,
  freshScore,
  headerSimilarity,
  lengthDelta,
  mapPool,
  maskSecret,
  sha256,
  shannonEntropy,
  simhash64,
} from "./native";
import { signalMeta } from "../signals";
import { hasDifferentialControl } from "../evidence-coverage";
import { simpleFetch, toRequestRecord, toResponseRecord } from "./http";
import type { HttpCapture } from "./http";
import { commandExists, interpolateCommand, splitArgs } from "./toolrun";
import type {
  CustomToolRecord,
  DataType,
} from "../types";

interface Candidate {
  target: string;
  url: string;
  host: string;
  path: string;
  statusCode: number | null;
  signalType: string;
  detector: string;
  verifierStatus: string;
  verifierHints?: {
    deterministicMatch?: boolean;
    sensitiveContext?: number;
    validFormat?: boolean;
    secretType?: string;
  };
  evidence: Record<string, unknown>;
  request: Record<string, unknown>;
  response: Record<string, unknown>;
  baseline?: BaselineRecord | null;
  diff?: {
    similarity: number;
    diffPct: number;
    lengthDeltaPct: number;
    headerSimilarity: number;
    candidateStatus: number | null;
    baselineStatus: number | null;
  };
  soft404?: boolean;
}

interface BaselineRecord {
  host: string;
  origin: string;
  probeUrl: string;
  status: number;
  body: string;
  bodyHash: string;
  simhash: string;
  contentLength: number;
  headers: Record<string, string>;
  contentType: string;
  bodySnippet: string;
}

function items(ctx: ExecContext, port = "in"): unknown[] {
  return flatten(ctx.inputs[port] ?? []);
}

function asType<T>(ctx: ExecContext, type: DataType, port = "in"): T {
  return coerceForPort(items(ctx, port), type) as T;
}

function asUrls(ctx: ExecContext, port = "in"): string[] {
  return asType<string[]>(ctx, "url-list", port);
}

function asHosts(ctx: ExecContext, port = "in"): string[] {
  return asType<string[]>(ctx, "host-list", port);
}

function asResponses(ctx: ExecContext, port = "in"): Record<string, unknown>[] {
  return asType<Record<string, unknown>[]>(ctx, "http-response-list", port);
}

function asCandidates(ctx: ExecContext, port = "in"): Candidate[] {
  return asType<Candidate[]>(ctx, "signal-candidate-list", port);
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.startsWith("/") ? url : "";
  }
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return `https://${extractHost(url)}`;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function captureFor(
  ctx: ExecContext,
  item: unknown,
  options: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<HttpCapture | null> {
  const url = itemUrl(item);
  if (!url) return null;
  try {
    return await ctx.fetchUrl(url, {
      maxBytes: options.maxBytes ?? 512_000,
      timeoutMs: options.timeoutMs ?? 15_000,
    });
  } catch (error) {
    ctx.log(`Fetch failed for ${url}: ${errorMessage(error)}`, "warn");
    return null;
  }
}

function responseCapture(
  response: Record<string, unknown>,
): HttpCapture | null {
  const status = Number(response.status ?? 0);
  if (!Number.isFinite(status) || status === 0) return null;
  const body = typeof response.body === "string" ? response.body : "";
  const headers = (response.headers as Record<string, string>) ?? {};
  return {
    url: String(response.url ?? ""),
    finalUrl: String(response.finalUrl ?? response.url ?? ""),
    method: "GET",
    status,
    statusText: "",
    headers,
    contentType: String(response.contentType ?? headers["content-type"] ?? ""),
    body,
    bodyHeadBase64: Buffer.from(body.slice(0, 32)).toString("base64"),
    bodyBytes: body.length,
    bodyHash: String(response.bodyHash ?? sha256(body)),
    isBinary: Boolean(response.isBinary),
    truncated: Boolean(response.truncated),
    redirects: [],
    timingMs: 0,
    requestHeaders: {},
  };
}

async function ensureCapture(
  ctx: ExecContext,
  item: unknown,
  options: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<HttpCapture | null> {
  if (item && typeof item === "object") {
    const record = item as Record<string, unknown>;
    if (typeof record.body === "string" && record.body.length > 0) {
      const fromResponse = responseCapture(record);
      if (fromResponse) return fromResponse;
    }
  }
  return captureFor(ctx, item, options);
}

function getPath(value: unknown, dotted: string): unknown {
  if (!dotted) return value;
  return dotted.split(".").reduce<unknown>((current, key) => {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function dedupeBy<T>(items: T[], key: (item: T) => string | null): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    result.push(item);
  }
  return result;
}

const EXECUTORS: Record<string, NodeExecutor> = {};

EXECUTORS.start = async () => ({ out: { started: true } });

EXECUTORS["target-input"] = async (ctx) => {
  const source = ctx.run.target?.trim()
    ? ctx.run.target
    : String(ctx.params.targets ?? "");
  const lines = source
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean);
  const targets = [...new Set(lines)];
  ctx.log(`Target input: ${targets.length} target(s)`, "info", { targets });
  return { out: targets };
};

EXECUTORS["scope-guard"] = async (ctx) => {
  const targets = asType<unknown[]>(ctx, "target-list");
  const allowed: unknown[] = [];
  let dropped = 0;
  for (const target of targets) {
    const raw =
      typeof target === "string" ? target : (itemUrl(target) ?? "");
    if (!raw) continue;
    const decision = ctx.scope.check(raw);
    if (decision.allowed) allowed.push(target);
    else {
      dropped += 1;
      ctx.log(`Scope blocked ${decision.host}: ${decision.reason}`, "warn");
    }
  }
  ctx.log(
    `Scope guard: ${allowed.length} passed, ${dropped} blocked`,
    dropped > 0 ? "warn" : "success",
  );
  return { out: allowed };
};

EXECUTORS.condition = async (ctx) => {
  const values = items(ctx);
  const operator = String(ctx.params.operator ?? "eq");
  const path = String(ctx.params.path ?? "");
  const compareRaw = String(ctx.params.value ?? "");
  const coerceNumber = ctx.params.coerceNumber !== false;
  const truthy: unknown[] = [];
  const falsy: unknown[] = [];
  for (const value of values) {
    let left = getPath(value, path);
    if (typeof left === "string" && coerceNumber && /^-?\d+(\.\d+)?$/.test(left)) {
      left = Number(left);
    }
    let right: unknown = compareRaw;
    if (typeof left === "number" && coerceNumber) right = Number(compareRaw);
    let result = false;
    switch (operator) {
      case "eq":
        result = left === right;
        break;
      case "neq":
        result = left !== right;
        break;
      case "gt":
        result = Number(left) > Number(right);
        break;
      case "gte":
        result = Number(left) >= Number(right);
        break;
      case "lt":
        result = Number(left) < Number(right);
        break;
      case "lte":
        result = Number(left) <= Number(right);
        break;
      case "contains":
        result = String(left ?? "").includes(String(right));
        break;
      case "not_contains":
        result = !String(left ?? "").includes(String(right));
        break;
      case "exists":
        result = left !== undefined && left !== null && left !== "";
        break;
      case "regex":
        try {
          result = new RegExp(String(right), "i").test(String(left ?? ""));
        } catch {
          result = false;
        }
        break;
      default:
        result = false;
    }
    if (result) truthy.push(value);
    else falsy.push(value);
  }
  ctx.log(`Condition ${path} ${operator} ${compareRaw}: ${truthy.length} true / ${falsy.length} false`);
  return { true: truthy, false: falsy };
};

EXECUTORS.merge = async (ctx) => {
  const combined: unknown[] = [];
  for (const port of ["a", "b", "c", "d"]) {
    combined.push(...flatten(ctx.inputs[port] ?? []));
  }
  let result = ctx.params.dedupe !== false
    ? dedupeBy(combined, (item) => {
        if (typeof item === "string") return `s:${item}`;
        if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          const identity =
            record.url ?? record.target ?? record.host ?? record.name;
          if (typeof identity === "string") return `o:${identity}`;
          return `j:${JSON.stringify(record).slice(0, 500)}`;
        }
        return `p:${String(item)}`;
      })
    : combined;
  if (ctx.params.sort === true) {
    result = [...result].sort((a, b) =>
      String(a).localeCompare(String(b)),
    );
  }
  ctx.log(`Merged ${combined.length} → ${result.length} items`);
  return { out: result };
};

EXECUTORS.loop = async (ctx) => {
  const values = items(ctx);
  return { item: values[0] ?? null, index: 0 };
};

EXECUTORS["loop-end"] = async (ctx) => ({ out: items(ctx) });

EXECUTORS.hitl = async (ctx) => {
  ctx.log("Human approval granted, continuing.", "success");
  return { out: items(ctx) };
};

EXECUTORS.output = async (ctx) => {
  const values = items(ctx);
  const snapshot = JSON.stringify(values, null, 2);
  const evidencePath = await ctx.saveEvidence(
    "output-snapshot.json",
    snapshot.slice(0, 4_000_000),
  );
  ctx.log(
    `Output "${ctx.params.title ?? "workflow"}" saved (${values.length} items) → ${evidencePath}`,
    "success",
  );
  return {};
};

EXECUTORS.subfinder = async (ctx) => {
  const domains = asHosts(ctx).slice(0, 20);
  if (domains.length === 0) return { out: [] };
  if (!(await commandExists("subfinder"))) {
    throw new Error("subfinder binary not found on PATH");
  }
  const timeout = Number(ctx.params.timeout ?? 180);
  const results = new Set<string>();
  for (const domain of domains) {
    ctx.scope.assert(domain);
    const args = ["-d", domain, "-silent", "-timeout", String(Math.max(1, timeout))];
    if (ctx.params.allSources) args.push("-all");
    if (ctx.params.recursive) args.push("-recursive");
    args.push(...splitArgs(ctx.params.extraArgs));
    const result = await ctx.runTool("subfinder", args, {
      timeoutMs: (timeout + 30) * 1000,
    });
    if (result.exitCode !== 0 && !result.stdout) {
      ctx.log(`subfinder failed for ${domain}: ${result.stderr.slice(0, 300)}`, "warn");
      continue;
    }
    for (const line of result.stdout.split(/\r?\n/)) {
      const host = line.trim().toLowerCase();
      if (/^[a-z0-9_*.-]+\.[a-z0-9_-]+$/i.test(host)) results.add(host);
    }
  }
  const filtered = [...results].filter((host) => ctx.scope.check(host).allowed);
  ctx.log(`subfinder: ${filtered.length} in-scope subdomains (${results.size} raw)`);
  return { out: filtered };
};

EXECUTORS.amass = async (ctx) => {
  const domains = asHosts(ctx).slice(0, 5);
  if (domains.length === 0) return { out: [] };
  if (!(await commandExists("amass"))) {
    throw new Error("amass binary not found on PATH");
  }
  const timeout = Number(ctx.params.timeout ?? 300);
  const results = new Set<string>();
  for (const domain of domains) {
    ctx.scope.assert(domain);
    const args = ["enum"];
    if (ctx.params.passive !== false) args.push("-passive");
    args.push("-d", domain);
    args.push(...splitArgs(ctx.params.extraArgs));
    const result = await ctx.runTool("amass", args, {
      timeoutMs: timeout * 1000,
    });
    for (const line of result.stdout.split(/\r?\n/)) {
      const host = line.trim().toLowerCase();
      if (!host || host.startsWith("[") || host.includes(" ")) continue;
      if (/^[a-z0-9_*.-]+\.[a-z0-9_-]+$/i.test(host)) results.add(host);
    }
    if (result.timedOut) {
      ctx.log(`amass timed out for ${domain}; keeping partial results`, "warn");
    }
  }
  const filtered = [...results].filter((host) => ctx.scope.check(host).allowed);
  ctx.log(`amass: ${filtered.length} in-scope subdomains`);
  return { out: filtered };
};

EXECUTORS["crt-sh"] = async (ctx) => {
  const domains = asHosts(ctx).slice(0, 10);
  const timeout = Number(ctx.params.timeout ?? 30);
  const results = new Set<string>();
  for (const domain of domains) {
    const decision = ctx.scope.check(domain);
    if (!decision.allowed) {
      ctx.log(`crt.sh skipped out-of-scope domain ${domain}`, "warn");
      continue;
    }
    const url = `https://crt.sh/?q=%25.${encodeURIComponent(domain)}&output=json${
      ctx.params.includeExpired ? "" : "&exclude=expired"
    }`;
    try {
      const capture = await ctx.fetchUrl(url, {
        timeoutMs: timeout * 1000,
        maxBytes: 8_000_000,
        allowOutOfScope: true,
      });
      if (capture.status !== 200) {
        ctx.log(`crt.sh returned ${capture.status} for ${domain}`, "warn");
        continue;
      }
      const parsed = JSON.parse(capture.body) as {
        name_value?: string;
        common_name?: string;
      }[];
      for (const entry of parsed) {
        const names = `${entry.name_value ?? ""}\n${entry.common_name ?? ""}`;
        for (const raw of names.split(/\r?\n/)) {
          const host = raw.trim().toLowerCase().replace(/^\*\./, "");
          if (!host) continue;
          if (!host.endsWith(domain)) continue;
          if (/^[a-z0-9_.-]+$/.test(host)) results.add(host);
        }
      }
    } catch (error) {
      ctx.log(`crt.sh failed for ${domain}: ${errorMessage(error)}`, "warn");
    }
  }
  const filtered = [...results]
    .filter((host) => ctx.scope.check(host).allowed)
    .slice(0, 10_000);
  ctx.log(`crt.sh: ${filtered.length} in-scope subdomains`);
  return { out: filtered };
};

EXECUTORS.dnsx = async (ctx) => {
  const hosts = asHosts(ctx).slice(0, 5000);
  if (hosts.length === 0) return { out: [] };
  if (!(await commandExists("dnsx"))) {
    throw new Error("dnsx binary not found on PATH");
  }
  const result = await ctx.runTool(
    "dnsx",
    [
      "-silent",
      "-a",
      "-resp",
      "-threads",
      String(ctx.params.threads ?? 50),
      ...splitArgs(ctx.params.extraArgs),
    ],
    { stdin: hosts.join("\n"), timeoutMs: Number(ctx.params.timeout ?? 60) * 1000 },
  );
  const resolved = new Set<string>();
  for (const line of result.stdout.split(/\r?\n/)) {
    const host = line.trim().split(/\s+/)[0]?.toLowerCase();
    if (host) resolved.add(host);
  }
  const filtered = [...resolved].filter(
    (host) => ctx.scope.check(host).allowed,
  );
  ctx.log(`dnsx: ${filtered.length} resolved hosts`);
  return { out: filtered };
};

EXECUTORS.httpx = async (ctx) => {
  const hosts = asHosts(ctx).slice(0, 10_000);
  if (hosts.length === 0) return { out: [] };
  if (!(await commandExists("httpx"))) {
    throw new Error("httpx binary not found on PATH");
  }
  const args = [
    "-silent",
    "-json",
    "-sc",
    "-title",
    "-td",
    "-cl",
    "-location",
    "-threads",
    String(ctx.params.threads ?? 50),
    "-rl",
    String(ctx.params.rateLimit ?? 50),
    "-timeout",
    String(ctx.params.timeout ?? 10),
    "-mc",
    String(ctx.params.statusCodes ?? "200,301,302,307,401,403"),
  ];
  const result = await ctx.runTool("httpx", args, {
    stdin: hosts.join("\n"),
    timeoutMs: 900_000,
  });
  const responses: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.trim().startsWith("{")) continue;
    try {
      const record = JSON.parse(line) as Record<string, unknown>;
      const url = String(record.url ?? record.input ?? "");
      if (!url || seen.has(url)) continue;
      const decision = ctx.scope.check(url);
      if (!decision.allowed) {
        ctx.log(`httpx result blocked by scope: ${url}`, "warn");
        continue;
      }
      seen.add(url);
      const location =
        typeof record.location === "string" ? record.location : null;
      responses.push({
        url,
        finalUrl: location
          ? (() => {
              try {
                return new URL(location, url).toString();
              } catch {
                return url;
              }
            })()
          : url,
        status: Number(record.status_code ?? record["status-code"] ?? 0),
        title: record.title ?? extractTitle("") ?? null,
        tech: Array.isArray(record.tech) ? record.tech : [],
        contentLength: Number(
          record.content_length ?? record["content-length"] ?? 0,
        ),
        webserver: record.webserver ?? null,
        host: record.host ?? extractHost(url),
        location,
        headers: record.header ?? {},
        body: null,
        detector: "httpx",
      });
    } catch {
      /* ignore malformed line */
    }
  }
  if (result.timedOut) {
    ctx.log("httpx timed out; keeping partial results", "warn");
  }
  ctx.log(`httpx: ${responses.length} live responses`);
  return { out: responses };
};

EXECUTORS.katana = async (ctx) => {
  const seeds = asUrls(ctx).slice(0, 25);
  if (seeds.length === 0) return { out: [] };
  if (!(await commandExists("katana"))) {
    throw new Error("katana binary not found on PATH");
  }
  const timeout = Number(ctx.params.timeout ?? 120);
  const maxUrls = Number(ctx.params.maxUrls ?? 200);
  const found = new Set<string>();
  for (const seed of seeds) {
    ctx.scope.assert(seed);
    const args = [
      "-silent",
      "-u",
      seed,
      "-d",
      String(ctx.params.depth ?? 2),
      "-c",
      "10",
      "-timeout",
      String(Math.min(30, timeout)),
      "-fs",
      "rdn",
    ];
    if (ctx.params.jsCrawl !== false) args.push("-jc");
    args.push(...splitArgs(ctx.params.extraArgs));
    const result = await ctx.runTool("katana", args, {
      timeoutMs: timeout * 1000,
    });
    let count = 0;
    for (const line of result.stdout.split(/\r?\n/)) {
      const url = line.trim();
      if (!/^https?:\/\//i.test(url)) continue;
      if (!ctx.scope.check(url).allowed) continue;
      if (found.has(url)) continue;
      found.add(url);
      count += 1;
      if (count >= maxUrls) break;
    }
    if (result.timedOut) {
      ctx.log(`katana timed out for ${seed}`, "warn");
    }
  }
  ctx.log(`katana: ${found.size} in-scope URLs`);
  return { out: [...found].slice(0, 20_000) };
};

EXECUTORS.gau = async (ctx) => {
  const domains = asHosts(ctx).slice(0, 20);
  if (domains.length === 0) return { out: [] };
  if (!(await commandExists("gau"))) {
    throw new Error("gau binary not found on PATH");
  }
  const timeout = Number(ctx.params.timeout ?? 90);
  const maxUrls = Number(ctx.params.maxUrls ?? 1000);
  const found = new Set<string>();
  for (const domain of domains) {
    ctx.scope.assert(domain);
    const args = [
      "--threads",
      "5",
      "--timeout",
      String(Math.max(10, Math.min(timeout, 120))),
    ];
    if (ctx.params.includeSubs !== false) args.push("--subs");
    args.push(domain);
    args.push(...splitArgs(ctx.params.extraArgs));
    const result = await ctx.runTool("gau", args, {
      timeoutMs: timeout * 1000,
    });
    let count = 0;
    for (const line of result.stdout.split(/\r?\n/)) {
      const url = line.trim();
      if (!/^https?:\/\//i.test(url)) continue;
      if (!ctx.scope.check(url).allowed) continue;
      found.add(url);
      count += 1;
      if (count >= maxUrls) break;
    }
  }
  ctx.log(`gau: ${found.size} in-scope historical URLs`);
  return { out: [...found].slice(0, 50_000) };
};

EXECUTORS.waybackurls = async (ctx) => {
  const domains = asHosts(ctx).slice(0, 20);
  if (domains.length === 0) return { out: [] };
  if (!(await commandExists("waybackurls"))) {
    throw new Error("waybackurls binary not found on PATH");
  }
  const timeout = Number(ctx.params.timeout ?? 90);
  const result = await ctx.runTool("waybackurls", [], {
    stdin: domains.join("\n"),
    timeoutMs: timeout * 1000,
  });
  const maxUrls = Number(ctx.params.maxUrls ?? 1000);
  const found = new Set<string>();
  for (const line of result.stdout.split(/\r?\n/)) {
    const url = line.trim();
    if (!/^https?:\/\//i.test(url)) continue;
    if (!ctx.scope.check(url).allowed) continue;
    found.add(url);
    if (found.size >= maxUrls) break;
  }
  ctx.log(`waybackurls: ${found.size} in-scope URLs`);
  return { out: [...found] };
};

EXECUTORS.paramspider = async (ctx) => {
  const domains = asHosts(ctx).slice(0, 10);
  if (domains.length === 0) return { out: [] };
  if (!(await commandExists("paramspider"))) {
    throw new Error("paramspider binary not found on PATH");
  }
  const timeout = Number(ctx.params.timeout ?? 120);
  const maxUrls = Number(ctx.params.maxUrls ?? 500);
  const found = new Set<string>();
  for (const domain of domains) {
    ctx.scope.assert(domain);
    const result = await ctx.runTool("paramspider", ["-d", domain, "-s"], {
      timeoutMs: timeout * 1000,
      cwd: "/tmp",
    });
    for (const line of result.stdout.split(/\r?\n/)) {
      const url = line.trim();
      if (!/^https?:\/\//i.test(url)) continue;
      if (!ctx.scope.check(url).allowed) continue;
      found.add(url);
      if (found.size >= maxUrls) break;
    }
    if (result.timedOut) {
      ctx.log(`paramspider timed out for ${domain}`, "warn");
    }
  }
  ctx.log(`paramspider: ${found.size} parameterized URLs`);
  return { out: [...found] };
};

const INTERESTING_ENDPOINT =
  /(admin|internal|debug|token|secret|api[_-]?key|graphql|upload|config|backup|actuator|swagger|api-docs|\.git|\.env|private|oauth|sso|console|manage|panel)/i;

EXECUTORS.linkfinder = async (ctx) => {
  const urls = asUrls(ctx).slice(0, Number(ctx.params.maxUrls ?? 50));
  if (urls.length === 0) return { out: [] };
  const interestingOnly = ctx.params.interestingOnly !== false;
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  await mapPool(
    urls,
    Number(ctx.params.concurrency ?? 5),
    async (url) => {
      const capture = await captureFor(ctx, url, {
        maxBytes: 1_000_000,
        timeoutMs: (Number(ctx.params.timeout ?? 15)) * 1000,
      });
      if (!capture) return;
      const scan =
        /javascript|ecmascript|json|html|text\/plain/i.test(
          capture.contentType,
        ) || /\.js(\?|$)/i.test(capture.finalUrl);
      if (!scan) return;
      const endpoints = extractUrlsFromText(capture.body, capture.finalUrl);
      const sourceHost = extractHost(capture.finalUrl);
      for (const endpoint of endpoints) {
        if (seen.has(endpoint)) continue;
        const host = extractHost(endpoint);
        if (!host) continue;
        if (ctx.params.includeExternal !== true && host !== sourceHost) {
          continue;
        }
        if (!ctx.scope.check(endpoint).allowed) continue;
        if (interestingOnly) {
          const path = pathOf(endpoint);
          if (!INTERESTING_ENDPOINT.test(path)) continue;
        }
        seen.add(endpoint);
        candidates.push({
          target: endpoint,
          url: endpoint,
          host,
          path: pathOf(endpoint),
          statusCode: null,
          signalType: "endpoint",
          detector: "linkfinder",
          verifierStatus: "unverified",
          evidence: {
            sourceUrl: capture.finalUrl,
            endpoint,
            bodyHash: capture.bodyHash,
            snippet: capture.body.slice(0, 500),
          },
          request: toRequestRecord(capture),
          response: toResponseRecord(capture, { bodyPreview: undefined }),
        });
        if (candidates.length >= 300) break;
      }
    },
  );
  const result = dedupeBy(candidates, (c) => `${c.host}|${c.path}`);
  ctx.log(`linkfinder: ${result.length} interesting endpoint candidates`);
  return { out: result };
};

const SECRET_PATTERNS: {
  name: string;
  type: string;
  regex: RegExp;
  sets: string[];
  requiresEntropy?: boolean;
}[] = [
  {
    name: "AWS Access Key ID",
    type: "aws-access-key",
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
    sets: ["balanced", "all", "cloud"],
  },
  {
    name: "AWS Secret Key",
    type: "aws-secret-key",
    regex: /aws.{0,20}(?:secret|private).{0,30}["'=:\s]([A-Za-z0-9/+=]{40})/gi,
    sets: ["balanced", "all", "cloud"],
    requiresEntropy: true,
  },
  {
    name: "Google API Key",
    type: "google-api-key",
    regex: /\bAIza[0-9A-Za-z\-_]{35}\b/g,
    sets: ["balanced", "all", "cloud"],
  },
  {
    name: "Stripe Secret",
    type: "stripe-secret",
    regex: /\bsk_live_[0-9a-zA-Z]{24,}\b/g,
    sets: ["balanced", "all"],
  },
  {
    name: "GitHub Token",
    type: "github-token",
    regex: /\bgh[pousr]_[A-Za-z0-9]{36}\b/g,
    sets: ["balanced", "all", "tokens"],
  },
  {
    name: "Slack Token",
    type: "slack-token",
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,72}\b/g,
    sets: ["balanced", "all", "tokens"],
  },
  {
    name: "Private Key",
    type: "private-key",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
    sets: ["balanced", "all", "tokens"],
  },
  {
    name: "JWT",
    type: "jwt",
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    sets: ["all", "tokens"],
  },
  {
    name: "OpenAI Key",
    type: "openai-key",
    regex: /\bsk-[A-Za-z0-9]{32,}\b/g,
    sets: ["all"],
  },
  {
    name: "Generic API secret",
    type: "generic-secret",
    regex:
      /(?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*["']([A-Za-z0-9_\-/+=]{16,})["']/gi,
    sets: ["balanced", "all", "tokens"],
    requiresEntropy: true,
  },
];

EXECUTORS["secret-scanner"] = async (ctx) => {
  const responses = asResponses(ctx).slice(
    0,
    Number(ctx.params.maxResponses ?? 100),
  );
  const patternSet = String(ctx.params.patternSet ?? "balanced");
  const minEntropy = Number(ctx.params.minEntropy ?? 3.2);
  const patterns = SECRET_PATTERNS.filter(
    (pattern) =>
      patternSet === "all" || pattern.sets.includes(patternSet),
  );
  const candidates: Candidate[] = [];
  await mapPool(
    responses,
    Number(ctx.params.concurrency ?? 5),
    async (response) => {
      const url = itemUrl(response);
      if (!url) return;
      const capture = await ensureCapture(ctx, response, {
        maxBytes: 2_000_000,
        timeoutMs: 15_000,
      });
      if (!capture || !capture.body) return;
      for (const pattern of patterns) {
        pattern.regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        let count = 0;
        while ((match = pattern.regex.exec(capture.body)) !== null) {
          count += 1;
          if (count > 25) break;
          const value = match[1] ?? match[0];
          if (!value || value.length < 8) continue;
          if (pattern.requiresEntropy && shannonEntropy(value) < minEntropy) {
            continue;
          }
          const index = match.index;
          const context = capture.body
            .slice(Math.max(0, index - 80), index + value.length + 80)
            .replace(/\s+/g, " ")
            .replace(value, maskSecret(value));
          candidates.push({
            target: capture.finalUrl,
            url: capture.finalUrl,
            host: extractHost(capture.finalUrl),
            path: pathOf(capture.finalUrl),
            statusCode: capture.status,
            signalType: "leaked-api-key",
            detector: "secret-scanner",
            verifierStatus: "unverified",
            verifierHints: {
              sensitiveContext: 1,
              secretType: pattern.type,
              deterministicMatch: false,
            },
            evidence: {
              secretType: pattern.type,
              secretName: pattern.name,
              masked: maskSecret(value),
              secretValue: value,
              context,
              entropy: Number(shannonEntropy(value).toFixed(3)),
              bodyHash: capture.bodyHash,
              body: capture.body.slice(0, 500_000),
              headers: capture.headers,
            },
            request: toRequestRecord(capture),
            response: toResponseRecord(capture, {
              bodyPreview: capture.body.slice(0, 4000),
            }),
          });
        }
      }
    },
  );
  const result = dedupeBy(
    candidates,
    (c) =>
      `${c.host}|${c.evidence.secretType}|${sha256(String(c.evidence.secretValue))}`,
  );
  ctx.log(`secret-scanner: ${result.length} credential-shaped candidates`);
  return { out: result };
};

EXECUTORS["header-analyzer"] = async (ctx) => {
  const responses = asResponses(ctx).slice(
    0,
    Number(ctx.params.maxResponses ?? 200),
  );
  const candidates: Candidate[] = [];
  await mapPool(responses, 5, async (response) => {
    const capture = await ensureCapture(ctx, response, {
      maxBytes: 64_000,
      timeoutMs: 12_000,
    });
    if (!capture) return;
    const headers = capture.headers;
    const base = {
      target: capture.finalUrl,
      url: capture.finalUrl,
      host: extractHost(capture.finalUrl),
      path: pathOf(capture.finalUrl),
      statusCode: capture.status,
      detector: "header-analyzer",
      verifierStatus: "unverified",
      request: toRequestRecord(capture),
      response: toResponseRecord(capture),
    } as const;
    const corsOrigin = headers["access-control-allow-origin"] ?? "";
    if (ctx.params.reportCors !== false && corsOrigin === "*") {
      candidates.push({
        ...base,
        signalType: "cors-wildcard",
        verifierHints: { sensitiveContext: 0.7 },
        evidence: {
          header: "access-control-allow-origin",
          value: corsOrigin,
          credentials: headers["access-control-allow-credentials"] ?? null,
          bodyHash: capture.bodyHash,
        },
      });
    }
    const server = headers["server"] ?? "";
    const poweredBy = headers["x-powered-by"] ?? "";
    if (
      ctx.params.reportServerLeak !== false &&
      (/(\d+\.\d+)/.test(server) || poweredBy)
    ) {
      candidates.push({
        ...base,
        signalType: "version-leak",
        verifierHints: { sensitiveContext: 0.5 },
        evidence: {
          server,
          poweredBy,
          bodyHash: capture.bodyHash,
        },
      });
    }
    if (ctx.params.reportMissing === true) {
      const missing: string[] = [];
      if (capture.finalUrl.startsWith("https://") && !headers["strict-transport-security"]) {
        missing.push("strict-transport-security");
      }
      if (!headers["content-security-policy"]) missing.push("content-security-policy");
      if (!headers["x-frame-options"]) missing.push("x-frame-options");
      if (!headers["x-content-type-options"]) missing.push("x-content-type-options");
      if (missing.length > 0) {
        candidates.push({
          ...base,
          signalType: "missing-security-header",
          verifierHints: { sensitiveContext: 0.35 },
          evidence: { missing, bodyHash: capture.bodyHash },
        });
      }
    }
  });
  const result = dedupeBy(candidates, (c) => `${c.host}|${c.signalType}`);
  ctx.log(`header-analyzer: ${result.length} header candidates`);
  return { out: result };
};

EXECUTORS["ip-extractor"] = async (ctx) => {
  const responses = asResponses(ctx).slice(
    0,
    Number(ctx.params.maxResponses ?? 100),
  );
  const includeLoopback = ctx.params.includeLoopback === true;
  const candidates: Candidate[] = [];
  await mapPool(
    responses,
    Number(ctx.params.concurrency ?? 5),
    async (response) => {
      const capture = await ensureCapture(ctx, response, {
        maxBytes: 2_000_000,
        timeoutMs: 15_000,
      });
      if (!capture || !capture.body) return;
      const seenIps = new Set<string>();
      const regex = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(capture.body)) !== null) {
        const ip = match[0];
        if (!isIPv4(ip) || seenIps.has(ip)) continue;
        if (ip.startsWith("127.") && !includeLoopback) continue;
        if (!isPrivateIp(ip)) continue;
        seenIps.add(ip);
        const index = match.index;
        candidates.push({
          target: capture.finalUrl,
          url: capture.finalUrl,
          host: extractHost(capture.finalUrl),
          path: pathOf(capture.finalUrl),
          statusCode: capture.status,
          signalType: "internal-ip",
          detector: "ip-extractor",
          verifierStatus: "unverified",
          verifierHints: { sensitiveContext: 1 },
          evidence: {
            ip,
            context: capture.body
              .slice(Math.max(0, index - 100), index + 100)
              .replace(/\s+/g, " "),
            bodyHash: capture.bodyHash,
            body: capture.body.slice(0, 500_000),
            headers: capture.headers,
          },
          request: toRequestRecord(capture),
          response: toResponseRecord(capture, {
            bodyPreview: capture.body.slice(0, 4000),
          }),
        });
      }
    },
  );
  const result = dedupeBy(candidates, (c) => `${c.host}|${c.evidence.ip}`);
  ctx.log(`ip-extractor: ${result.length} internal IP candidates`);
  return { out: result };
};

interface CheckerOptions {
  signalType: string;
  defaultPaths: string[];
  validate: (
    capture: HttpCapture,
    probePath: string,
  ) => { valid: boolean; deterministic: boolean; detail: string };
}

async function runPathChecker(
  ctx: ExecContext,
  options: CheckerOptions,
): Promise<Record<string, unknown>> {
  const urls = asUrls(ctx);
  if (urls.length === 0) return { out: [] };
  const origins = dedupeBy(
    urls.map((url) => ({ url, origin: originOf(itemUrl(url) ?? url) })),
    (item) => item.origin,
  ).slice(0, Number(ctx.params.maxTargets ?? 100));
  const rawPaths = String(ctx.params.paths ?? options.defaultPaths.join("\n"))
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((path) => (path.startsWith("/") ? path : `/${path}`));
  const timeout = Number(ctx.params.timeout ?? 10);
  const jobs: { origin: string; path: string }[] = [];
  for (const { origin } of origins) {
    for (const probePath of rawPaths) {
      jobs.push({ origin, path: probePath });
    }
  }
  const candidates: Candidate[] = [];
  await mapPool(jobs, Number(ctx.params.concurrency ?? 5), async (job) => {
    const probeUrl = `${job.origin}${job.path}`;
    if (!ctx.scope.check(probeUrl).allowed) return;
    const capture = await captureFor(ctx, probeUrl, {
      maxBytes: 256_000,
      timeoutMs: timeout * 1000,
    });
    if (!capture) return;
    if (![200, 201, 202, 203, 206, 301, 302, 307, 308].includes(capture.status)) {
      return;
    }
    const validation = options.validate(capture, job.path);
    if (!validation.valid) {
      ctx.log(
        `Rejected ${probeUrl}: ${validation.detail}`,
        "info",
      );
      return;
    }
    const evidencePath = await ctx.saveEvidence(
      `${options.signalType}-${extractHost(job.origin)}${job.path.replace(/\//g, "_")}.json`,
      JSON.stringify(
        {
          request: {
            method: "GET",
            url: probeUrl,
            headers: capture.requestHeaders,
          },
          response: {
            status: capture.status,
            headers: capture.headers,
            body: capture.body.slice(0, 256_000),
          },
        },
        null,
        2,
      ),
    );
    candidates.push({
      target: probeUrl,
      url: probeUrl,
      host: extractHost(job.origin),
      path: job.path,
      statusCode: capture.status,
      signalType: options.signalType,
      detector: options.signalType,
      verifierStatus: validation.deterministic
        ? "verified-format"
        : "unverified",
      verifierHints: {
        deterministicMatch: validation.deterministic,
        sensitiveContext:
          options.signalType === "sensitive-path" ? 0.6 : 1,
      },
      evidence: {
        detail: validation.detail,
        valid: validation.valid,
        body: capture.body.slice(0, 500_000),
        bodySnippet: capture.body.slice(0, 4000),
        bodyHash: capture.bodyHash,
        headers: capture.headers,
        contentType: capture.contentType,
        contentLength: capture.bodyBytes,
        evidencePath,
      },
      request: toRequestRecord(capture),
      response: toResponseRecord(capture, {
        bodyPreview: capture.body.slice(0, 4000),
        evidencePath,
      }),
    });
  });
  const ordered = [...candidates].sort((a, b) => {
    if (a.signalType === "exposed-git" && b.signalType === "exposed-git") {
      const rank = (candidate: Candidate) =>
        candidate.path.endsWith("/HEAD") ? 0 : 1;
      return rank(a) - rank(b);
    }
    return 0;
  });
  const result = dedupeBy(ordered, (c) => {
    if (c.signalType === "exposed-git") return `${c.host}|git`;
    return `${c.host}|${c.signalType}|${c.evidence.bodyHash}`;
  });
  ctx.log(`${options.signalType}: ${result.length} validated candidates`);
  return { out: result };
}

EXECUTORS["git-checker"] = async (ctx) =>
  runPathChecker(ctx, {
    signalType: "exposed-git",
    defaultPaths: ["/.git/HEAD", "/.git/config"],
    validate: (capture, probePath) => {
      const body = capture.body.trim();
      if (probePath.endsWith("/HEAD")) {
        const valid =
          /^ref:\s+refs\/[a-z]+\/.+/i.test(body) ||
          /^[0-9a-f]{40}$/i.test(body) ||
          /^[0-9a-f]{64}$/i.test(body);
        return {
          valid,
          deterministic: valid,
          detail: valid ? "valid git HEAD" : "body is not a git ref",
        };
      }
      const valid = /\[core\]/i.test(body);
      return {
        valid,
        deterministic: valid,
        detail: valid ? "valid git config" : "missing [core] section",
      };
    },
  });

EXECUTORS["env-checker"] = async (ctx) =>
  runPathChecker(ctx, {
    signalType: "exposed-env",
    defaultPaths: ["/.env", "/.env.local", "/.env.production", "/.env.backup"],
    validate: (capture) => {
      if (/<html|<!doctype/i.test(capture.body.slice(0, 500))) {
        return { valid: false, deterministic: false, detail: "HTML page" };
      }
      const assignments = capture.body
        .split(/\r?\n/)
        .filter((line) => /^[A-Z][A-Z0-9_]{1,64}\s*=/.test(line.trim()));
      const valid = assignments.length >= 1;
      return {
        valid,
        deterministic: assignments.length >= 2,
        detail: `${assignments.length} KEY=VALUE line(s)`,
      };
    },
  });

EXECUTORS["backup-checker"] = async (ctx) =>
  runPathChecker(ctx, {
    signalType: "exposed-backup",
    defaultPaths: [
      "/backup.zip",
      "/www.zip",
      "/site.tar.gz",
      "/db.sql",
      "/index.php.bak",
      "/config.php~",
    ],
    validate: (capture, probePath) => {
      const head = Buffer.from(capture.bodyHeadBase64, "base64");
      const isZip = head[0] === 0x50 && head[1] === 0x4b;
      const isGzip = head[0] === 0x1f && head[1] === 0x8b;
      const looksSql =
        /insert into|create table|mysql dump/i.test(
          capture.body.slice(0, 20_000),
        );
      const looksSource =
        /<\?php|function\s+\w+\(/i.test(capture.body.slice(0, 5000));
      const valid =
        isZip ||
        isGzip ||
        looksSql ||
        (probePath.endsWith(".bak") || probePath.endsWith("~")
          ? looksSource
          : true);
      return {
        valid,
        deterministic: isZip || isGzip || looksSql,
        detail: isZip
          ? "ZIP magic bytes"
          : isGzip
            ? "gzip magic bytes"
            : looksSql
              ? "SQL dump markers"
              : looksSource
                ? "source code markers"
                : "content-type only",
      };
    },
  });

EXECUTORS["path-prober"] = async (ctx) =>
  runPathChecker(ctx, {
    signalType: String(ctx.params.signalType ?? "sensitive-path"),
    defaultPaths: ["/"],
    validate: (capture) => {
      const isHtml = /<html|<!doctype/i.test(capture.body.slice(0, 500));
      const valid =
        capture.status >= 200 &&
        capture.status < 400 &&
        (!isHtml || capture.body.length < 200_000);
      return {
        valid,
        deterministic: false,
        detail: isHtml ? "HTML page (soft-404 filter required)" : "direct content",
      };
    },
  });

EXECUTORS["soft404-baseline"] = async (ctx) => {
  const candidates = asCandidates(ctx);
  if (candidates.length === 0) return { out: [] };
  const hosts = dedupeBy(candidates, (candidate) => candidate.host).slice(
    0,
    Number(ctx.params.maxHosts ?? 50),
  );
  const probesPerHost = Number(ctx.params.probesPerHost ?? 2);
  const timeout = Number(ctx.params.timeout ?? 10);
  const baselineByHost = new Map<string, BaselineRecord | null>();
  await mapPool(
    hosts,
    Number(ctx.params.concurrency ?? 4),
    async ({ host, url }) => {
      const origin = originOf(url);
      let chosen: BaselineRecord | null = null;
      for (let probe = 0; probe < probesPerHost; probe += 1) {
        const token = crypto.randomBytes(6).toString("hex");
        const probeUrl = `${origin}/__bf_probe_${token}_${probe}`;
        try {
          const capture = await ctx.fetchUrl(probeUrl, {
            maxBytes: 512_000,
            timeoutMs: timeout * 1000,
          });
          const baseline: BaselineRecord = {
            host,
            origin,
            probeUrl,
            status: capture.status,
            body: capture.body,
            bodyHash: capture.bodyHash,
            simhash: simhash64(capture.body),
            contentLength: capture.bodyBytes,
            headers: capture.headers,
            contentType: capture.contentType,
            bodySnippet: capture.body.slice(0, 2000),
          };
          if (
            !chosen ||
            (chosen.status === 404 && capture.status !== 404) ||
            (chosen.status !== 404 &&
              capture.status === 200 &&
              capture.bodyBytes < chosen.contentLength)
          ) {
            chosen = baseline;
          }
        } catch (error) {
          ctx.log(
            `Baseline probe failed for ${host}: ${errorMessage(error)}`,
            "warn",
          );
        }
      }
      baselineByHost.set(host, chosen);
      if (chosen) {
        await ctx.saveEvidence(
          `baseline-${host}.json`,
          JSON.stringify(
            {
              host,
              probeUrl: chosen.probeUrl,
              status: chosen.status,
              bodyHash: chosen.bodyHash,
              simhash: chosen.simhash,
              contentLength: chosen.contentLength,
              headers: chosen.headers,
              bodySnippet: chosen.bodySnippet,
            },
            null,
            2,
          ),
        );
      }
    },
  );
  let baselined = 0;
  const output = candidates.map((candidate) => {
    const baseline = baselineByHost.get(candidate.host) ?? null;
    if (baseline) baselined += 1;
    return {
      ...candidate,
      baseline: baseline
        ? {
            ...baseline,
            body: baseline.body.slice(0, 512_000),
          }
        : null,
    };
  });
  ctx.log(
    `soft404-baseline: ${baselined}/${candidates.length} candidates have a host baseline`,
  );
  return { out: output };
};

EXECUTORS["diff-comparator"] = async (ctx) => {
  const candidates = asCandidates(ctx);
  const similarityThreshold = Number(ctx.params.similarityThreshold ?? 0.92);
  const lengthThreshold = Number(ctx.params.lengthDeltaThreshold ?? 0.05);
  const headerThreshold = Number(ctx.params.headerThreshold ?? 0.9);
  let filtered = 0;
  const output: Candidate[] = [];
  for (const original of candidates) {
    let candidate = original;
    const baseline = candidate.baseline ?? null;
    if (!baseline) {
      output.push({
        ...candidate,
        verifierStatus: "no-baseline",
        soft404: false,
        diff: {
          similarity: 0,
          diffPct: 1,
          lengthDeltaPct: 1,
          headerSimilarity: 0,
          candidateStatus: candidate.statusCode,
          baselineStatus: null,
        },
      });
      continue;
    }
    let body =
      typeof candidate.evidence?.body === "string"
        ? (candidate.evidence.body as string)
        : "";
    let headers =
      (candidate.evidence?.headers as Record<string, string> | undefined) ??
      (candidate.response?.headers as Record<string, string> | undefined) ??
      {};
    let status = candidate.statusCode;
    if (!body) {
      const capture = await captureFor(ctx, candidate.url, {
        maxBytes: 512_000,
        timeoutMs: 15_000,
      });
      if (capture) {
        body = capture.body;
        headers = capture.headers;
        status = capture.status;
        candidate = {
          ...candidate,
          statusCode: capture.status,
          response: toResponseRecord(capture),
          request: toRequestRecord(capture),
          evidence: {
            ...candidate.evidence,
            body: capture.body.slice(0, 512_000),
            bodyHash: capture.bodyHash,
            headers: capture.headers,
          },
        };
      }
    }
    const similarity = bodySimilarity(body, baseline.body);
    const hdrSimilarity = headerSimilarity(headers, baseline.headers);
    const delta = lengthDelta(body.length, baseline.body.length);
    const exactHash =
      Boolean(candidate.evidence?.bodyHash) &&
      candidate.evidence.bodyHash === baseline.bodyHash;
    const soft404 =
      exactHash ||
      (status === baseline.status &&
        similarity >= similarityThreshold &&
        delta <= lengthThreshold &&
        hdrSimilarity >= headerThreshold);
    if (soft404) filtered += 1;
    output.push({
      ...candidate,
      statusCode: status,
      soft404,
      verifierStatus: soft404 ? "soft404-filtered" : "distinct",
      diff: {
        similarity: Number(similarity.toFixed(4)),
        diffPct: Number((1 - similarity).toFixed(4)),
        lengthDeltaPct: Number(delta.toFixed(4)),
        headerSimilarity: Number(hdrSimilarity.toFixed(4)),
        candidateStatus: status,
        baselineStatus: baseline.status,
      },
    });
  }
  await ctx.saveEvidence(
    "diff-report.json",
    JSON.stringify(
      output.map((candidate) => ({
        target: candidate.target,
        signalType: candidate.signalType,
        status: candidate.statusCode,
        baselineStatus: candidate.diff?.baselineStatus,
        diff: candidate.diff,
        soft404: candidate.soft404,
      })),
      null,
      2,
    ),
  );
  ctx.log(
    `diff-comparator: ${filtered}/${output.length} candidates filtered as soft-404`,
    filtered > 0 ? "warn" : "success",
  );
  return { out: output };
};

EXECUTORS["git-content-verifier"] = async (ctx) => {
  const candidates = asCandidates(ctx).slice(
    0,
    Number(ctx.params.maxCandidates ?? 50),
  );
  const output: Candidate[] = [];
  for (const candidate of candidates) {
    if (candidate.signalType !== "exposed-git") {
      output.push(candidate);
      continue;
    }
    const origin = originOf(candidate.url);
    let headBody = String(candidate.evidence.body ?? "");
    let headValid =
      /^ref:\s+refs\/[a-z]+\/.+/im.test(headBody) ||
      /^[0-9a-f]{40}$/im.test(headBody);
    if (!candidate.path.endsWith("/HEAD")) {
      try {
        const capture = await ctx.fetchUrl(`${origin}/.git/HEAD`, {
          maxBytes: 16_000,
          timeoutMs: 12_000,
        });
        headBody = capture.body;
        headValid =
          /^ref:\s+refs\/[a-z]+\/.+/im.test(headBody) ||
          /^[0-9a-f]{40}$/im.test(headBody);
      } catch (error) {
        ctx.log(
          `HEAD fetch failed for ${candidate.host}: ${errorMessage(error)}`,
          "warn",
        );
      }
    }
    let configValid = false;
    let configSnippet = "";
    if (ctx.params.fetchConfig !== false) {
      try {
        const capture = await ctx.fetchUrl(`${origin}/.git/config`, {
          maxBytes: 64_000,
          timeoutMs: 12_000,
        });
        configValid =
          /\[core\]/i.test(capture.body) &&
          /repositoryformatversion/i.test(capture.body);
        configSnippet = capture.body.slice(0, 1500);
      } catch (error) {
        ctx.log(
          `Config fetch failed for ${candidate.host}: ${errorMessage(error)}`,
          "warn",
        );
      }
    }
    const verified = headValid && (configValid || ctx.params.fetchConfig === false);
    output.push({
      ...candidate,
      verifierStatus: verified ? "verified-content" : "content-mismatch",
      verifierHints: {
        ...candidate.verifierHints,
        deterministicMatch: verified,
      },
      evidence: {
        ...candidate.evidence,
        verification: { headValid, configValid, configSnippet },
      },
    });
  }
  const verified = output.filter(
    (candidate) => candidate.verifierStatus === "verified-content",
  ).length;
  ctx.log(`git-content-verifier: ${verified} content-verified repositories`);
  return { out: output };
};

const FORMAT_VALIDATORS: Record<string, (value: string) => boolean> = {
  "aws-access-key": (value) => /^AKIA[0-9A-Z]{16}$/.test(value),
  "aws-secret-key": (value) => /^[A-Za-z0-9/+=]{40}$/.test(value),
  "google-api-key": (value) => /^AIza[0-9A-Za-z\-_]{35}$/.test(value),
  "stripe-secret": (value) => /^sk_live_[0-9a-zA-Z]{24,}$/.test(value),
  "github-token": (value) => /^gh[pousr]_[A-Za-z0-9]{36}$/.test(value),
  "slack-token": (value) => /^xox[baprs]-/.test(value),
  "openai-key": (value) => /^sk-[A-Za-z0-9]{32,}$/.test(value),
  "private-key": (value) => /BEGIN .*PRIVATE KEY/.test(value),
  jwt: (value) => {
    const parts = value.split(".");
    if (parts.length !== 3) return false;
    try {
      JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
      return true;
    } catch {
      return false;
    }
  },
  "generic-secret": (value) => value.length >= 16,
};

async function liveProviderCheck(
  type: string,
  value: string,
): Promise<{ checked: boolean; live: boolean; detail: string }> {
  if (type === "github-token") {
    try {
      const result = await simpleFetch("https://api.github.com/user", {
        headers: { authorization: `Bearer ${value}` },
        timeoutMs: 10_000,
      });
      return {
        checked: true,
        live: result.status === 200,
        detail: `GitHub API returned ${result.status}`,
      };
    } catch (error) {
      return { checked: true, live: false, detail: errorMessage(error) };
    }
  }
  if (type === "openai-key") {
    try {
      const result = await simpleFetch("https://api.openai.com/v1/models", {
        headers: { authorization: `Bearer ${value}` },
        timeoutMs: 10_000,
      });
      return {
        checked: true,
        live: result.status === 200,
        detail: `OpenAI API returned ${result.status}`,
      };
    } catch (error) {
      return { checked: true, live: false, detail: errorMessage(error) };
    }
  }
  return { checked: false, live: false, detail: "No live checker for this type" };
}

EXECUTORS["secret-live-checker"] = async (ctx) => {
  const candidates = asCandidates(ctx).slice(
    0,
    Number(ctx.params.maxCandidates ?? 50),
  );
  const minEntropy = Number(ctx.params.minEntropy ?? 3.5);
  const liveCheck = ctx.params.liveCheck === true;
  const output: Candidate[] = [];
  for (const candidate of candidates) {
    if (candidate.signalType !== "leaked-api-key") {
      output.push(candidate);
      continue;
    }
    const type = String(candidate.verifierHints?.secretType ?? "generic-secret");
    const value = String(candidate.evidence.secretValue ?? "");
    const validator = FORMAT_VALIDATORS[type];
    const formatValid =
      Boolean(validator?.(value)) && shannonEntropy(value) >= minEntropy;
    let live = false;
    let liveDetail = "";
    if (liveCheck && formatValid) {
      const result = await liveProviderCheck(type, value);
      live = result.live;
      liveDetail = result.detail;
      ctx.log(
        `Live check ${result.checked ? "executed" : "skipped"} for ${maskSecret(value)}: ${result.detail}`,
        result.live ? "success" : "info",
      );
    }
    const verifierStatus = !formatValid
      ? "rejected-format"
      : live
        ? "verified-live"
        : "verified-format";
    output.push({
      ...candidate,
      verifierStatus,
      verifierHints: {
        ...candidate.verifierHints,
        validFormat: formatValid,
        deterministicMatch: formatValid,
      },
      evidence: {
        ...candidate.evidence,
        livCheck: liveCheck,
        live,
        liveDetail,
        verifiedAt: new Date().toISOString(),
      },
    });
  }
  const verified = output.filter((candidate) =>
    candidate.verifierStatus.startsWith("verified"),
  ).length;
  ctx.log(`secret-verifier: ${verified} format/live verified secrets`);
  return { out: output };
};

EXECUTORS["ip-verifier"] = async (ctx) => {
  const candidates = asCandidates(ctx).slice(
    0,
    Number(ctx.params.maxCandidates ?? 100),
  );
  const requirePrivate = ctx.params.requirePrivate !== false;
  const output = candidates.map((candidate) => {
    if (candidate.signalType !== "internal-ip") return candidate;
    const ip = String(candidate.evidence.ip ?? "");
    const valid = requirePrivate ? isPrivateIp(ip) : isIPv4(ip);
    return {
      ...candidate,
      verifierStatus: valid ? "verified-ip" : "rejected-ip",
      verifierHints: {
        ...candidate.verifierHints,
        deterministicMatch: valid,
      },
      evidence: {
        ...candidate.evidence,
        ipClass: valid ? "private" : "public-or-invalid",
        verifiedAt: new Date().toISOString(),
      },
    };
  });
  const verified = output.filter(
    (candidate) => candidate.verifierStatus === "verified-ip",
  ).length;
  ctx.log(`ip-verifier: ${verified} private/internal IP disclosures`);
  return { out: output };
};

function deterministicScore(candidate: Candidate): number {
  const status = candidate.verifierStatus;
  if (status.startsWith("verified")) return 1;
  if (candidate.verifierHints?.deterministicMatch) return 1;
  if (status === "distinct") return 0.35;
  if (status === "no-baseline") return 0.25;
  if (status === "rejected-format" || status === "content-mismatch") return 0.02;
  return 0.1;
}

function contextScore(candidate: Candidate): number {
  if (candidate.verifierHints?.sensitiveContext !== undefined) {
    return clamp01(candidate.verifierHints.sensitiveContext);
  }
  switch (candidate.signalType) {
    case "leaked-api-key":
    case "internal-ip":
    case "exposed-git":
    case "exposed-env":
    case "exposed-backup":
      return 1;
    case "cors-wildcard":
      return 0.7;
    case "sensitive-path":
      return 0.6;
    case "version-leak":
      return 0.5;
    case "missing-security-header":
      return 0.35;
    case "endpoint":
      return 0.2;
    default:
      return 0.4;
  }
}

EXECUTORS["scoring-engine"] = async (ctx) => {
  const candidates = asCandidates(ctx);
  const threshold = Number(ctx.params.threshold ?? 0.85);
  const knownFpPenalty = Number(ctx.params.knownFpPenalty ?? 0.45);
  const markKnownFp = ctx.params.markKnownFp !== false;
  const includeGenericEndpoints = ctx.params.includeGenericEndpoints === true;
  const verified: unknown[] = [];
  const review: unknown[] = [];
  let filtered = 0;
  let skipped = 0;
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.signalType === "endpoint" && !includeGenericEndpoints) {
      skipped += 1;
      continue;
    }
    const identity = `${candidate.host}|${candidate.signalType}|${candidate.path}`;
    if (seen.has(identity)) {
      skipped += 1;
      continue;
    }
    seen.add(identity);
    const meta = signalMeta(candidate.signalType);
    const hasControl = hasDifferentialControl({
      baseline: candidate.baseline,
      diff: candidate.diff,
    });
    const diffDelta = hasControl
      ? clamp01((candidate.diff?.diffPct ?? 0) * 2.5)
      : 0;
    const fresh = freshScore(
      (candidate.evidence.headers as Record<string, string>) ?? {},
    );
    const breakdown = {
      deterministic: Number((0.45 * deterministicScore(candidate)).toFixed(4)),
      differential: Number((0.25 * diffDelta).toFixed(4)),
      sensitiveContext: Number((0.2 * contextScore(candidate)).toFixed(4)),
      freshness: Number((0.1 * fresh).toFixed(4)),
    };
    let score = clamp01(
      breakdown.deterministic +
        breakdown.differential +
        breakdown.sensitiveContext +
        breakdown.freshness,
    );
    const knownFp =
      markKnownFp &&
      ctx.isKnownFp({
        signalType: candidate.signalType,
        host: candidate.host,
        path: candidate.path,
      });
    if (candidate.soft404) {
      score = 0;
      filtered += 1;
    } else if (knownFp) {
      score = clamp01(score - knownFpPenalty);
      breakdown.deterministic = Number(
        Math.max(0, breakdown.deterministic - knownFpPenalty).toFixed(4),
      );
      filtered += 1;
    }
    const state: "verified" | "review" | "filtered" = candidate.soft404
      ? "filtered"
      : knownFp
        ? "filtered"
        : hasControl && score >= threshold
          ? "verified"
          : "review";
    const verifierStatus = knownFp ? "known-fp" : candidate.verifierStatus;
    const finding = ctx.saveFinding({
      target: candidate.target,
      host: candidate.host,
      path: candidate.path,
      method: "GET",
      signalType: candidate.signalType,
      title: `${meta.title} — ${candidate.host}${candidate.path}`,
      statusCode: candidate.statusCode,
      baselineDiff: candidate.diff?.diffPct ?? null,
      verifierStatus,
      score: Number(score.toFixed(4)),
      scoreBreakdown: breakdown,
      evidence: {
        ...candidate.evidence,
        diff: candidate.diff ?? null,
        baseline: candidate.baseline
          ? {
              status: candidate.baseline.status,
              bodyHash: candidate.baseline.bodyHash,
              contentLength: candidate.baseline.contentLength,
              headers: candidate.baseline.headers,
              bodySnippet: candidate.baseline.bodySnippet,
              probeUrl: candidate.baseline.probeUrl,
            }
          : null,
        knownFp,
        verificationGate: hasControl ? "control-present" : "missing-control",
      },
      request: candidate.request,
      response: candidate.response,
      state,
    });
    if (state === "verified") verified.push(finding);
    else if (state === "review") review.push(finding);
    else filtered += 0;
  }
  await ctx.saveEvidence(
    "scoring-report.json",
    JSON.stringify(
      {
        threshold,
        verified: verified.length,
        review: review.length,
        filtered,
        skipped,
      },
      null,
      2,
    ),
  );
  ctx.log(
    `scoring-engine: ${verified.length} verified, ${review.length} review, ${filtered} filtered (threshold ${threshold})`,
    verified.length > 0 ? "success" : "info",
  );
  return { verified, review };
};

function parseJsonLines(text: string): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      results.push(JSON.parse(trimmed) as Record<string, unknown>);
    } catch {
      /* ignore */
    }
  }
  return results;
}

EXECUTORS.nuclei = async (ctx) => {
  const urls = asUrls(ctx).slice(0, 25);
  if (urls.length === 0) return { out: [] };
  if (!(await commandExists("nuclei"))) {
    throw new Error("nuclei binary not found on PATH");
  }
  const timeout = Number(ctx.params.timeout ?? 300);
  const findings: unknown[] = [];
  for (const url of urls) {
    ctx.scope.assert(url);
    const args = [
      "-silent",
      "-jsonl",
      "-u",
      url,
      "-severity",
      String(ctx.params.severity ?? "low,medium,high,critical"),
      "-rl",
      String(ctx.params.rateLimit ?? 50),
      "-nc",
      ...splitArgs(ctx.params.extraArgs),
    ];
    if (ctx.params.tags) args.push("-tags", String(ctx.params.tags));
    const result = await ctx.runTool("nuclei", args, {
      timeoutMs: timeout * 1000,
    });
    for (const match of parseJsonLines(result.stdout)) {
      if (!ctx.scope.check(String(match["matched-at"] ?? url)).allowed) continue;
      const info = (match.info ?? {}) as Record<string, unknown>;
      const severity = String(info.severity ?? "unknown").toLowerCase();
      const title = String(info.name ?? match["template-id"] ?? "Nuclei match");
      const finding = ctx.saveFinding({
        target: String(match["matched-at"] ?? match.host ?? url),
        host: extractHost(String(match.host ?? url)),
        path: pathOf(String(match["matched-at"] ?? url)),
        method: "GET",
        signalType: "nuclei-match",
        title: `${title} (${severity})`,
        statusCode: null,
        baselineDiff: null,
        verifierStatus: "template-match",
        score: severity === "critical" ? 0.8 : severity === "high" ? 0.76 : 0.68,
        scoreBreakdown: {
          templateMatch: 0.6,
          severity:
            severity === "critical" ? 0.25 : severity === "high" ? 0.2 : 0.12,
        },
        evidence: {
          templateId: match["template-id"] ?? null,
          matcherName: match["matcher-name"] ?? null,
          severity,
          matchedAt: match["matched-at"] ?? null,
          curlCommand: match["curl-command"] ?? null,
          extracted: match["extracted-results"] ?? [],
          request: String(match.request ?? "").slice(0, 4000),
          response: String(match.response ?? "").slice(0, 8000),
        },
        request: {
          method: "GET",
          url: String(match["matched-at"] ?? url),
          curlCommand: match["curl-command"] ?? null,
        },
        response: {
          status: null,
          bodyPreview: String(match.response ?? "").slice(0, 8000),
        },
        state: "review",
      });
      findings.push(finding);
    }
    if (result.timedOut) {
      ctx.log(`nuclei timed out for ${url}`, "warn");
    }
  }
  ctx.log(`nuclei: ${findings.length} template matches (review state)`);
  return { out: findings };
};

EXECUTORS.ffuf = async (ctx) => {
  const urls = asUrls(ctx).slice(0, Number(ctx.params.maxUrls ?? 20));
  if (urls.length === 0) return { out: [] };
  if (!(await commandExists("ffuf"))) {
    throw new Error("ffuf binary not found on PATH");
  }
  const wordlist = String(
    ctx.params.wordlist ?? "/usr/share/wordlists/dirb/common.txt",
  );
  const found = new Set<string>();
  for (const base of urls) {
    ctx.scope.assert(base);
    const result = await ctx.runTool(
      "ffuf",
      [
        "-u",
        `${base.replace(/\/$/, "")}/FUZZ`,
        "-w",
        wordlist,
        "-mc",
        "200,301,302,307,401,403",
        "-rate",
        String(ctx.params.rateLimit ?? 50),
        "-t",
        "20",
        "-s",
        ...splitArgs(ctx.params.extraArgs),
      ],
      { timeoutMs: Number(ctx.params.timeout ?? 120) * 1000 },
    );
    for (const line of result.stdout.split(/\r?\n/)) {
      const match = line.match(/^([^\s[]+)/);
      if (!match) continue;
      const candidateUrl = match[1];
      const absolute = /^https?:\/\//i.test(candidateUrl)
        ? candidateUrl
        : `${base.replace(/\/$/, "")}/${candidateUrl.replace(/^\//, "")}`;
      if (!ctx.scope.check(absolute).allowed) continue;
      found.add(absolute);
    }
  }
  ctx.log(`ffuf: ${found.size} discovered URLs`);
  return { out: [...found] };
};

EXECUTORS.gobuster = async (ctx) => {
  const urls = asUrls(ctx).slice(0, Number(ctx.params.maxUrls ?? 20));
  if (urls.length === 0) return { out: [] };
  if (!(await commandExists("gobuster"))) {
    throw new Error("gobuster binary not found on PATH");
  }
  const wordlist = String(
    ctx.params.wordlist ?? "/usr/share/wordlists/dirb/common.txt",
  );
  const found = new Set<string>();
  for (const base of urls) {
    ctx.scope.assert(base);
    const result = await ctx.runTool(
      "gobuster",
      [
        "dir",
        "-u",
        base,
        "-w",
        wordlist,
        "-t",
        String(ctx.params.threads ?? 20),
        "-q",
        "--no-error",
      ],
      { timeoutMs: Number(ctx.params.timeout ?? 120) * 1000 },
    );
    for (const line of result.stdout.split(/\r?\n/)) {
      const match = line.match(/^(\/[^\s]*)\s+\(Status:\s*(\d+)\)/);
      if (!match) continue;
      const absolute = `${base.replace(/\/$/, "")}${match[1]}`;
      if (!ctx.scope.check(absolute).allowed) continue;
      found.add(absolute);
    }
  }
  ctx.log(`gobuster: ${found.size} discovered paths`);
  return { out: [...found] };
};

EXECUTORS.nmap = async (ctx) => {
  const hosts = asHosts(ctx).slice(0, 50);
  if (hosts.length === 0) return { out: [] };
  if (!(await commandExists("nmap"))) {
    throw new Error("nmap binary not found on PATH");
  }
  const args = [
    "-Pn",
    "-p",
    String(ctx.params.ports ?? "80,443,8080,8443"),
    "--open",
    "-oG",
    "-",
  ];
  if (ctx.params.serviceDetect !== false) args.unshift("-sV");
  const results: Record<string, unknown>[] = [];
  for (const host of hosts) {
    ctx.scope.assert(host);
    const result = await ctx.runTool("nmap", [...args, host], {
      timeoutMs: Number(ctx.params.timeout ?? 300) * 1000,
    });
    for (const line of result.stdout.split(/\r?\n/)) {
      if (!line.startsWith("Host:")) continue;
      const portsPart = line.split("Ports:")[1];
      if (!portsPart) continue;
      for (const entry of portsPart.split(",")) {
        const fields = entry.trim().split("/");
        const port = Number(fields[0]);
        if (!port) continue;
        results.push({
          target: `${host}:${port}`,
          url: `${host}:${port}`,
          host,
          path: "",
          statusCode: null,
          signalType: "open-port",
          detector: "nmap",
          verifierStatus: "verified-ip",
          verifierHints: { deterministicMatch: true, sensitiveContext: 0.5 },
          evidence: {
            port,
            state: fields[1],
            protocol: fields[2],
            service: fields[4] ?? "",
            version: fields.slice(5).join("/"),
          },
          request: { method: "TCP", url: `${host}:${port}` },
          response: {},
        });
      }
    }
  }
  ctx.log(`nmap: ${results.length} open ports across ${hosts.length} hosts`);
  return { out: results };
};

EXECUTORS.sqlmap = async (ctx) => {
  const urls = asUrls(ctx).slice(0, 5);
  if (urls.length === 0) return { out: [] };
  if (!(await commandExists("sqlmap"))) {
    throw new Error("sqlmap binary not found on PATH");
  }
  const findings: unknown[] = [];
  for (const url of urls) {
    ctx.scope.assert(url);
    ctx.log(`sqlmap: starting authorized check for ${url}`, "warn");
    const result = await ctx.runTool(
      "sqlmap",
      [
        "-u",
        url,
        "--batch",
        "--level",
        String(ctx.params.level ?? 1),
        "--risk",
        String(ctx.params.risk ?? 1),
        "--output-dir",
        `/tmp/bountyflow-sqlmap-${ctx.run.id}`,
        ...splitArgs(ctx.params.extraArgs),
      ],
      { timeoutMs: Number(ctx.params.timeout ?? 600) * 1000 },
    );
    const vulnerable =
      /is vulnerable|back-end DBMS|injection point/i.test(result.stdout);
    if (!vulnerable) {
      ctx.log(`sqlmap: no confirmed injection for ${url}`);
      continue;
    }
    const match = result.stdout.match(
      /Parameter:\s*([^\n]+)[\s\S]{0,400}?Type:\s*([^\n]+)[\s\S]{0,400}?Title:\s*([^\n]+)/i,
    );
    const finding = ctx.saveFinding({
      target: url,
      host: extractHost(url),
      path: pathOf(url),
      method: "GET",
      signalType: "sql-injection",
      title: `SQL injection — ${match?.[1] ?? "parameter"} (${match?.[3] ?? "confirmed"})`,
      statusCode: null,
      baselineDiff: null,
      verifierStatus: "sqlmap-confirmed",
      score: 0.86,
      scoreBreakdown: {
        deterministic: 0.45,
        toolConfirmation: 0.35,
        sensitiveContext: 0.2,
      },
      evidence: {
        parameter: match?.[1] ?? null,
        injectionType: match?.[2] ?? null,
        title: match?.[3] ?? null,
        command: `${result.binary} ${result.args.join(" ")}`,
        stdout: result.stdout.slice(-20_000),
      },
      request: {
        method: "GET",
        url,
        curl: `curl -i '${url}'`,
      },
      response: { stdout: result.stdout.slice(-8000) },
      state: "review",
    });
    findings.push(finding);
  }
  ctx.log(`sqlmap: ${findings.length} injection confirmations`);
  return { out: findings };
};

export function makeCustomExecutor(tool: CustomToolRecord): NodeExecutor {
  return async (ctx) => {
    const inputsJson = JSON.stringify(ctx.inputs);
    const command = interpolateCommand(tool.command, ctx.params, inputsJson);
    ctx.log(`Custom node ${tool.name}: running isolated command`);
    const result = await ctx.runShell(command, {
      stdin: inputsJson,
      timeoutMs: Number(ctx.params.__timeout ?? 120) * 1000,
      cwd: "/tmp",
    });
    await ctx.saveEvidence(
      "custom-output.txt",
      `${result.stdout}\n\n--- STDERR ---\n${result.stderr}`,
    );
    if (result.exitCode !== 0) {
      ctx.log(
        `Custom node exited ${result.exitCode}: ${result.stderr.slice(0, 300)}`,
        "warn",
      );
    }
    const firstOutput = tool.outputs[0]?.id ?? "out";
    let parsed: unknown = result.stdout;
    if (tool.parser.mode === "json") {
      try {
        parsed = JSON.parse(result.stdout);
        if (tool.parser.jsonPath) {
          parsed = tool.parser.jsonPath
            .split(".")
            .reduce<unknown>(
              (acc, key) =>
                acc && typeof acc === "object"
                  ? (acc as Record<string, unknown>)[key]
                  : undefined,
              parsed,
            );
        }
      } catch {
        parsed = [];
        ctx.log("Custom node JSON parser could not parse stdout", "warn");
      }
    } else if (tool.parser.mode === "regex") {
      try {
        const regex = new RegExp(tool.parser.regex ?? "(.*)", "g");
        const group = tool.parser.group ?? 0;
        parsed = [...result.stdout.matchAll(regex)].map(
          (match) => match[group],
        );
      } catch {
        parsed = [];
        ctx.log("Custom node regex parser failed", "warn");
      }
    } else {
      parsed = result.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    }
    return { [firstOutput]: parsed };
  };
}

export function getExecutor(
  type: string,
  customTool?: CustomToolRecord,
): NodeExecutor | undefined {
  if (customTool) return makeCustomExecutor(customTool);
  return EXECUTORS[type];
}

export function hasExecutor(type: string): boolean {
  return Boolean(EXECUTORS[type]);
}

export const _internal = {
  EXECUTORS,
  getPath,
  dedupeBy,
  originOf,
  pathOf,
  clamp01,
};
