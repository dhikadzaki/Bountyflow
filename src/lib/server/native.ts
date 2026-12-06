import crypto from "node:crypto";

const MASK64 = (1n << 64n) - 1n;

function fnv1a64(text: string): bigint {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & MASK64;
  }
  return hash;
}

export function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

export function normalizeBody(body: string): string {
  return body
    .toLowerCase()
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, " _uuid_ ")
    .replace(/\b[0-9a-f]{32,}\b/g, " _hex_ ")
    .replace(/\b\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}(:\d{2})?(\.\d+)?z?\b/g, " _time_ ")
    .replace(/\b[a-z0-9+/]{40,}={0,2}\b/g, " _b64_ ")
    .replace(/\b\d{10,13}\b/g, " _num_ ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeForSimhash(text: string): string[] {
  const normalized = normalizeBody(text).slice(0, 120_000);
  return normalized
    .split(/[^a-z0-9_]+/)
    .filter((token) => token.length > 1)
    .slice(0, 20_000);
}

export function simhash64(text: string): string {
  const tokens = tokenizeForSimhash(text);
  if (tokens.length === 0) return "0".repeat(16);
  const vector = new Array<number>(64).fill(0);
  const weighted = new Map<string, number>();
  for (const token of tokens) {
    weighted.set(token, (weighted.get(token) ?? 0) + 1);
  }
  for (const [token, weight] of weighted) {
    const hash = fnv1a64(token);
    for (let bit = 0; bit < 64; bit += 1) {
      const set = (hash >> BigInt(bit)) & 1n;
      vector[bit] += set === 1n ? weight : -weight;
    }
  }
  let result = 0n;
  for (let bit = 0; bit < 64; bit += 1) {
    if (vector[bit] > 0) result |= 1n << BigInt(bit);
  }
  return result.toString(16).padStart(16, "0");
}

export function hammingDistanceHex(a: string, b: string): number {
  let x = BigInt(`0x${a || "0"}`) ^ BigInt(`0x${b || "0"}`);
  let count = 0;
  while (x > 0n) {
    count += Number(x & 1n);
    x >>= 1n;
  }
  return count;
}

export function simhashSimilarity(bodyA: string, bodyB: string): number {
  return 1 - hammingDistanceHex(simhash64(bodyA), simhash64(bodyB)) / 64;
}

export function levenshteinRatio(a: string, b: string): number {
  const maxLen = 1800;
  const left = a.slice(0, maxLen);
  const right = b.slice(0, maxLen);
  if (left === right) return 1;
  const longer = Math.max(left.length, right.length);
  if (longer === 0) return 1;
  let previous = new Array<number>(right.length + 1);
  let current = new Array<number>(right.length + 1);
  for (let j = 0; j <= right.length; j += 1) previous[j] = j;
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + cost,
      );
    }
    [previous, current] = [current, previous];
  }
  return 1 - previous[right.length] / longer;
}

export function bodySimilarity(bodyA: string, bodyB: string): number {
  const a = normalizeBody(bodyA);
  const b = normalizeBody(bodyB);
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  if (a === b) return 1;
  const sim = simhashSimilarity(bodyA, bodyB);
  if (Math.max(a.length, b.length) <= 4000) {
    const lev = levenshteinRatio(a, b);
    return Math.max(0, Math.min(1, sim * 0.6 + lev * 0.4));
  }
  return Math.max(0, Math.min(1, sim));
}

const STABLE_HEADERS = [
  "content-type",
  "server",
  "x-powered-by",
  "via",
  "x-generator",
  "x-aspnet-version",
  "x-drupal-cache",
  "x-runtime",
  "cache-control",
  "content-language",
  "x-frame-options",
  "x-content-type-options",
];

function stableHeaderPairs(headers: Record<string, string>): Set<string> {
  const pairs = new Set<string>();
  for (const key of STABLE_HEADERS) {
    const value = headers[key];
    if (value) pairs.add(`${key}:${value.toLowerCase().trim().slice(0, 160)}`);
  }
  if (headers["content-type"]) {
    pairs.add(`ct:${headers["content-type"].split(";")[0]!.trim()}`);
  }
  return pairs;
}

export function headerSimilarity(
  a: Record<string, string>,
  b: Record<string, string>,
): number {
  const left = stableHeaderPairs(a);
  const right = stableHeaderPairs(b);
  if (left.size === 0 && right.size === 0) return 0.5;
  const union = new Set([...left, ...right]);
  let intersection = 0;
  for (const item of left) if (right.has(item)) intersection += 1;
  return union.size === 0 ? 0.5 : intersection / union.size;
}

export function lengthDelta(a: number, b: number): number {
  const max = Math.max(a, b, 1);
  return Math.abs(a - b) / max;
}

export function shannonEntropy(value: string): number {
  if (!value) return 0;
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export function maskSecret(value: string): string {
  if (value.length <= 8) return "*".repeat(value.length);
  return `${value.slice(0, 4)}${"*".repeat(
    Math.min(12, Math.max(4, value.length - 8)),
  )}${value.slice(-4)}`;
}

export function extractTitle(body: string): string | null {
  const match = body.match(/<title[^>]*>([\s\S]{1,300}?)<\/title>/i);
  if (!match) return null;
  return match[1].replace(/\s+/g, " ").trim().slice(0, 200) || null;
}

export function extractUrlsFromText(text: string, baseUrl: string): string[] {
  const results = new Set<string>();
  const patterns = [
    /(["'`])((?:https?:\/\/|\/)[^"'`\s<>]{2,300})\1/g,
    /(?:url|path|endpoint|api|href|src)\s*[:=]\s*["']([^"'<>]{2,300})["']/gi,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const raw = match[2] ?? match[1];
      if (!raw) continue;
      if (raw.startsWith("//")) {
        try {
          results.add(new URL(`https:${raw}`).toString());
        } catch {
          /* ignore */
        }
        continue;
      }
      if (!raw.startsWith("/") && !/^https?:\/\//i.test(raw)) continue;
      if (/\.(png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf|eot|mp4)(\?|$)/i.test(raw)) {
        continue;
      }
      try {
        results.add(new URL(raw, baseUrl).toString());
      } catch {
        /* ignore */
      }
      if (results.size > 500) break;
    }
  }
  return [...results];
}

export function freshScore(headers: Record<string, string>): number {
  const source = headers["last-modified"] ?? headers["date"];
  if (!source) return 0.6;
  const time = Date.parse(source);
  if (Number.isNaN(time)) return 0.6;
  const ageDays = (Date.now() - time) / 86_400_000;
  if (ageDays < 0) return 0.7;
  if (ageDays < 30) return 1;
  if (ageDays < 180) return 0.8;
  return 0.5;
}

export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from(
    { length: Math.max(1, Math.min(concurrency, items.length)) },
    async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        results[index] = await worker(items[index]!, index);
      }
    },
  );
  await Promise.all(runners);
  return results;
}
