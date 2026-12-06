export class ScopeViolation extends Error {
  host: string;
  pattern: string;
  constructor(host: string, detail: string) {
    super(`Out-of-scope request blocked: ${host} (${detail})`);
    this.name = "ScopeViolation";
    this.host = host;
    this.pattern = detail;
  }
}

export function extractHost(input: string): string {
  let value = input.trim().toLowerCase();
  if (!value) return "";
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split("/")[0]?.split("?")[0]?.split("#")[0] ?? "";
  value = value.split("@").pop() ?? value;
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    if (end !== -1) return value.slice(1, end);
  }
  if (value.includes(":") && !isIPv6(value)) {
    const [host] = value.split(":");
    return host;
  }
  return value;
}

export function isIPv6(value: string): boolean {
  return value.split(":").length > 2;
}

export function isIp(value: string): boolean {
  return isIPv4(value) || isIPv6(value);
}

export function isIPv4(value: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

export function canonicalPattern(line: string): string {
  let value = line.trim().toLowerCase();
  if (!value) return "";
  value = value.replace(/\s+#.*$/, "");
  if (value.startsWith("#")) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(value)) {
    value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
    value = value.split("/")[0] ?? value;
  }
  value = value.replace(/\/+$/, "");
  const cidrParts = value.split("/");
  if (
    cidrParts.length === 2 &&
    isIPv4(cidrParts[0]) &&
    /^\d{1,2}$/.test(cidrParts[1])
  ) {
    return value;
  }
  value = value.split("/")[0] ?? value;
  value = value.replace(/:\d+$/, "");
  return value.replace(/\.$/, "");
}

export function parseScopeLines(text: string | string[] | undefined): string[] {
  const lines = Array.isArray(text) ? text : (text ?? "").split(/[\n,]/);
  const seen = new Set<string>();
  for (const line of lines) {
    const pattern = canonicalPattern(line);
    if (pattern) seen.add(pattern);
  }
  return [...seen];
}

function ipv4ToInt(ip: string): number | null {
  if (!isIPv4(ip)) return null;
  return (
    ip
      .split(".")
      .reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0
  );
}

export function ipInCidr(ip: string, cidr: string): boolean {
  const [range, bitsRaw] = cidr.split("/");
  const bits = Number(bitsRaw);
  if (!isIPv4(ip) || !isIPv4(range) || Number.isNaN(bits) || bits < 0 || bits > 32) {
    return false;
  }
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip)! & mask) === (ipv4ToInt(range)! & mask);
}

export function hostMatchesPattern(hostRaw: string, patternRaw: string): boolean {
  const host = extractHost(hostRaw);
  const pattern = canonicalPattern(patternRaw);
  if (!host || !pattern) return false;
  if (pattern === "*") return true;
  if (pattern.includes("/") && isIPv4(host)) return ipInCidr(host, pattern);
  if (isIp(pattern)) return host === pattern;
  if (isIp(host)) {
    return pattern === host;
  }
  if (pattern.startsWith("*.")) {
    const base = pattern.slice(2);
    return host === base || host.endsWith(`.${base}`);
  }
  if (pattern.includes("*")) {
    const escaped = pattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*");
    return new RegExp(`^${escaped}$`).test(host);
  }
  return host === pattern || host.endsWith(`.${pattern}`);
}

export interface ScopeDecision {
  allowed: boolean;
  host: string;
  reason: string;
}

export class ScopeGuard {
  allow: string[];
  deny: string[];

  constructor(allow: string[] = [], deny: string[] = []) {
    this.allow = [...new Set(allow.map(canonicalPattern).filter(Boolean))];
    this.deny = [...new Set(deny.map(canonicalPattern).filter(Boolean))];
  }

  check(target: string): ScopeDecision {
    const host = extractHost(target);
    if (!host) return { allowed: false, host, reason: "empty host" };
    const deniedBy = this.deny.find((p) => hostMatchesPattern(host, p));
    if (deniedBy) {
      return { allowed: false, host, reason: `denied by ${deniedBy}` };
    }
    if (this.allow.length === 0) {
      return { allowed: false, host, reason: "scope allowlist is empty" };
    }
    const matched = this.allow.find((p) => hostMatchesPattern(host, p));
    if (!matched) {
      return { allowed: false, host, reason: "host is not in scope" };
    }
    return { allowed: true, host, reason: `matched ${matched}` };
  }

  assert(target: string): string {
    const decision = this.check(target);
    if (!decision.allowed) {
      throw new ScopeViolation(decision.host, decision.reason);
    }
    return decision.host;
  }

  filter<T>(items: T[], toTarget: (item: T) => string | null): T[] {
    return items.filter((item) => {
      const target = toTarget(item);
      return target ? this.check(target).allowed : false;
    });
  }
}

export function isPrivateIp(ip: string): boolean {
  if (!isIPv4(ip)) return false;
  const n = ipv4ToInt(ip)!;
  const inRange = (base: string, bits: number) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (ipv4ToInt(base)! & mask);
  };
  return (
    inRange("10.0.0.0", 8) ||
    inRange("172.16.0.0", 12) ||
    inRange("192.168.0.0", 16) ||
    inRange("127.0.0.0", 8) ||
    inRange("169.254.0.0", 16) ||
    inRange("100.64.0.0", 10) ||
    inRange("0.0.0.0", 8)
  );
}
