import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { addArtifact, EVIDENCE_DIR } from "./db";
import { ScopeGuard } from "../scope";

export interface HttpCapture {
  url: string;
  finalUrl: string;
  method: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  contentType: string;
  body: string;
  bodyHeadBase64: string;
  bodyBytes: number;
  bodyHash: string;
  isBinary: boolean;
  truncated: boolean;
  redirects: string[];
  timingMs: number;
  requestHeaders: Record<string, string>;
  error?: string;
}

export interface FetchOptions {
  method?: "GET" | "HEAD";
  timeoutMs?: number;
  maxBytes?: number;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  allowOutOfScope?: boolean;
  maxRedirects?: number;
}

const DEFAULT_HEADERS: Record<string, string> = {
  "user-agent":
    "BountyFlow/1.0 (self-hosted security workflow builder; authorized testing only)",
  accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.5",
  "accept-encoding": "gzip, deflate",
};

function headersToObject(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  headers.forEach((value, key) => {
    result[key.toLowerCase()] = value;
  });
  return result;
}

function isTextual(contentType: string): boolean {
  return (
    contentType.includes("text/") ||
    contentType.includes("json") ||
    contentType.includes("javascript") ||
    contentType.includes("xml") ||
    contentType.includes("x-www-form-urlencoded") ||
    contentType.includes("yaml") ||
    contentType.includes("csv") ||
    contentType === ""
  );
}

function decodeBody(buffer: Buffer, contentType: string): { text: string; binary: boolean } {
  const sample = buffer.subarray(0, 4096);
  const hasNull = sample.includes(0);
  const binary = hasNull || (!isTextual(contentType) && buffer.length > 0);
  if (binary) {
    return { text: buffer.toString("latin1", 0, Math.min(buffer.length, 8192)), binary: true };
  }
  return { text: buffer.toString("utf8"), binary: false };
}

async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<{ buffer: Buffer; truncated: boolean }> {
  if (!response.body) return { buffer: Buffer.alloc(0), truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          const remaining = maxBytes - (total - value.byteLength);
          if (remaining > 0) chunks.push(value.subarray(0, remaining));
          truncated = true;
          break;
        }
        chunks.push(value);
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
  }
  return { buffer: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))), truncated };
}

export async function safeFetch(
  url: string,
  scope: ScopeGuard,
  options: FetchOptions = {},
): Promise<HttpCapture> {
  const started = Date.now();
  const method = options.method ?? "GET";
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxBytes = options.maxBytes ?? 1_000_000;
  const maxRedirects = options.maxRedirects ?? 5;
  const requestHeaders = { ...DEFAULT_HEADERS, ...(options.headers ?? {}) };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Fetch timeout")), timeoutMs);
  const onAbort = () => controller.abort(new Error("Cancelled"));
  options.signal?.addEventListener("abort", onAbort, { once: true });

  const redirects: string[] = [];
  let current = url;
  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (!options.allowOutOfScope) scope.assert(current);
      const target = new URL(current);
      if (!["http:", "https:"].includes(target.protocol)) {
        throw new Error(`Unsupported protocol: ${target.protocol}`);
      }
      const response = await fetch(current, {
        method,
        headers: requestHeaders,
        redirect: "manual",
        signal: controller.signal,
      });
      const location = response.headers.get("location");
      if (
        [301, 302, 303, 307, 308].includes(response.status) &&
        location &&
        hop < maxRedirects
      ) {
        const next = new URL(location, current).toString();
        if (!options.allowOutOfScope) {
          const decision = scope.check(next);
          if (!decision.allowed) {
            throw new Error(
              `Redirect blocked by scope guard: ${next} (${decision.reason})`,
            );
          }
        }
        redirects.push(current);
        current = next;
        continue;
      }
      let body = "";
      let bodyBytes = 0;
      let truncated = false;
      let bodyHeadBase64 = "";
      if (method !== "HEAD") {
        const read = await readCapped(response, maxBytes);
        const contentType = response.headers.get("content-type") ?? "";
        const decoded = decodeBody(read.buffer, contentType);
        body = decoded.text;
        bodyBytes = read.buffer.length;
        truncated = read.truncated;
        bodyHeadBase64 = read.buffer.subarray(0, 64).toString("base64");
      }
      const contentType = response.headers.get("content-type") ?? "";
      return {
        url,
        finalUrl: current,
        method,
        status: response.status,
        statusText: response.statusText,
        headers: headersToObject(response.headers),
        contentType,
        body,
        bodyHeadBase64,
        bodyBytes,
        bodyHash: crypto.createHash("sha256").update(body).digest("hex"),
        isBinary: !isTextual(contentType) && body.length > 0,
        truncated,
        redirects,
        timingMs: Date.now() - started,
        requestHeaders,
      };
    }
    throw new Error("Too many redirects");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

export async function simpleFetch(
  url: string,
  options: { timeoutMs?: number; headers?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error("Fetch timeout")),
    options.timeoutMs ?? 20_000,
  );
  const onAbort = () => controller.abort(new Error("Cancelled"));
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await fetch(url, {
      headers: { "user-agent": DEFAULT_HEADERS["user-agent"], ...(options.headers ?? {}) },
      signal: controller.signal,
      redirect: "follow",
    });
    const text = await response.text();
    return { status: response.status, text, headers: headersToObject(response.headers) };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
}

export interface EvidenceStoreAdapter {
  mkdir: (directory: string) => Promise<void>;
  writeFile: (filePath: string, content: string) => Promise<void>;
  unlink: (filePath: string) => Promise<void>;
  register: (artifact: Parameters<typeof addArtifact>[0]) => void;
}

const defaultEvidenceStore: EvidenceStoreAdapter = {
  mkdir: async (directory) => {
    await fs.mkdir(directory, { recursive: true });
  },
  writeFile: async (filePath, content) => {
    await fs.writeFile(filePath, content, "utf8");
  },
  unlink: async (filePath) => {
    await fs.unlink(filePath);
  },
  register: addArtifact,
};

export async function saveEvidenceWithAdapter(
  rootDirectory: string,
  runId: string,
  nodeId: string,
  name: string,
  content: string,
  store: EvidenceStoreAdapter,
): Promise<string> {
  const dir = path.join(rootDirectory, safeSegment(runId), safeSegment(nodeId));
  await store.mkdir(dir);
  const suffix = crypto.randomBytes(3).toString("hex");
  const filename = `${Date.now()}-${suffix}-${safeSegment(name) || "evidence.txt"}`;
  const fullPath = path.join(dir, filename);
  await store.writeFile(fullPath, content);
  const relativePath = path.relative(rootDirectory, fullPath);
  try {
    store.register({
      runId,
      nodeId,
      kind: name.replace(/\.[^.]+$/, "") || "evidence",
      path: relativePath,
      meta: {
        name,
        bytes: Buffer.byteLength(content, "utf8"),
        sha256: crypto.createHash("sha256").update(content).digest("hex"),
      },
    });
  } catch (error) {
    await store.unlink(fullPath).catch(() => undefined);
    throw error;
  }
  return relativePath;
}

export async function saveEvidence(
  runId: string,
  nodeId: string,
  name: string,
  content: string,
): Promise<string> {
  return saveEvidenceWithAdapter(
    EVIDENCE_DIR,
    runId,
    nodeId,
    name,
    content,
    defaultEvidenceStore,
  );
}

export function toRequestRecord(capture: HttpCapture): Record<string, unknown> {
  return {
    method: capture.method,
    url: capture.url,
    finalUrl: capture.finalUrl,
    headers: capture.requestHeaders,
    redirects: capture.redirects,
  };
}

export function toResponseRecord(
  capture: HttpCapture,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    status: capture.status,
    statusText: capture.statusText,
    headers: capture.headers,
    contentType: capture.contentType,
    contentLength:
      Number(capture.headers["content-length"] ?? 0) || capture.bodyBytes,
    bodyHash: capture.bodyHash,
    bodyPreview: capture.body.slice(0, 12_000),
    truncated: capture.truncated,
    timingMs: capture.timingMs,
    ...extra,
  };
}

export function header(capture: HttpCapture, name: string): string {
  return capture.headers[name.toLowerCase()] ?? "";
}
