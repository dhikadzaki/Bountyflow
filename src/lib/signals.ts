export interface SignalMeta {
  title: string;
  description: string;
  color: string;
  badge: string;
}

export const SIGNAL_META: Record<string, SignalMeta> = {
  "exposed-git": {
    title: "Exposed .git",
    description: "Git metadata reachable and content-validated",
    color: "#f472b6",
    badge: "bg-pink-500/15 text-pink-300 border-pink-500/30",
  },
  "leaked-api-key": {
    title: "Leaked API Key",
    description: "Credential-shaped string with format/entropy verification",
    color: "#fbbf24",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  "internal-ip": {
    title: "Internal Hostname / IP",
    description: "Private address disclosed in unauthenticated response",
    color: "#fb923c",
    badge: "bg-orange-500/15 text-orange-300 border-orange-500/30",
  },
  "exposed-env": {
    title: "Exposed .env",
    description: "Environment file with KEY=VALUE structure",
    color: "#a3e635",
    badge: "bg-lime-500/15 text-lime-300 border-lime-500/30",
  },
  "exposed-backup": {
    title: "Exposed Backup",
    description: "Archive or database dump without auth",
    color: "#22d3ee",
    badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
  },
  "cors-wildcard": {
    title: "CORS Misconfig",
    description: "Wildcard/credentialed cross-origin policy",
    color: "#c084fc",
    badge: "bg-purple-500/15 text-purple-300 border-purple-500/30",
  },
  "version-leak": {
    title: "Version Leak",
    description: "Server or framework version disclosure",
    color: "#60a5fa",
    badge: "bg-blue-500/15 text-blue-300 border-blue-500/30",
  },
  "missing-security-header": {
    title: "Missing Header",
    description: "Defense-in-depth header absent",
    color: "#94a3b8",
    badge: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  },
  "sensitive-path": {
    title: "Sensitive Path",
    description: "Potentially sensitive content reachable",
    color: "#facc15",
    badge: "bg-yellow-500/15 text-yellow-300 border-yellow-500/30",
  },
  "open-port": {
    title: "Open Port",
    description: "Network service exposed",
    color: "#38bdf8",
    badge: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  },
  "nuclei-match": {
    title: "Nuclei Match",
    description: "Template matcher hit (review recommended)",
    color: "#c084fc",
    badge: "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30",
  },
  "sql-injection": {
    title: "SQL Injection",
    description: "sqlmap-confirmed injection candidate",
    color: "#f87171",
    badge: "bg-red-500/15 text-red-300 border-red-500/30",
  },
  endpoint: {
    title: "Discovered Endpoint",
    description: "Endpoint found in JavaScript or crawl output",
    color: "#34d399",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  },
  "secret-material": {
    title: "Secret Material",
    description: "Potential secret requiring verification",
    color: "#fbbf24",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  "sensitive-content": {
    title: "Sensitive Content",
    description: "Content matched a sensitive pattern",
    color: "#fb923c",
    badge: "bg-orange-500/15 text-orange-300 border-orange-500/30",
  },
};

export function signalMeta(type: string): SignalMeta {
  return (
    SIGNAL_META[type] ?? {
      title: type.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      description: "Unclassified signal",
      color: "#94a3b8",
      badge: "bg-slate-500/15 text-slate-300 border-slate-500/30",
    }
  );
}
