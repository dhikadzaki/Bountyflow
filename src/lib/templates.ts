import { BUILTIN_MAP } from "./catalog";
import type {
  FlowEdge,
  FlowGraph,
  FlowNode,
  NodeDefinition,
} from "./types";

export interface TemplateSeed {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  graph: FlowGraph;
}

function defaultsFor(type: string): Record<string, unknown> {
  const definition = BUILTIN_MAP.get(type);
  const params: Record<string, unknown> = {};
  definition?.params.forEach((p) => {
    params[p.key] = p.default ?? "";
  });
  return params;
}

function node(
  id: string,
  type: string,
  x: number,
  y: number,
  params: Record<string, unknown> = {},
): FlowNode {
  const definition: NodeDefinition | undefined = BUILTIN_MAP.get(type);
  return {
    id,
    type: "workflow",
    position: { x, y },
    data: {
      nodeType: type,
      params: { ...defaultsFor(type), ...params },
    },
    ...(definition ? {} : {}),
  };
}

function edge(
  source: string,
  target: string,
  sourceHandle = "out",
  targetHandle = "in",
): FlowEdge {
  return {
    id: `e-${source}-${sourceHandle}-${target}-${targetHandle}`,
    source,
    target,
    sourceHandle,
    targetHandle,
  };
}

function reconGraph(): FlowGraph {
  const nodes = [
    node("start", "start", 0, 120),
    node("target", "target-input", 0, 260, {
      targets: "example.com",
    }),
    node("scope", "scope-guard", 0, 440, {
      allow: "*.example.com",
      deny: "",
    }),
    node("subfinder", "subfinder", 320, 380),
    node("amass", "amass", 320, 540),
    node("crtsh", "crt-sh", 320, 700),
    node("merge-subs", "merge", 620, 520),
    node("httpx", "httpx", 880, 520),
    node("condition", "condition", 1140, 520, {
      path: "status",
      operator: "gte",
      value: "500",
    }),
    node("katana", "katana", 1420, 360),
    node("gau", "gau", 1420, 520),
    node("paramspider", "paramspider", 1420, 680),
    node("merge-urls", "merge", 1700, 520),
    node("report", "output", 1980, 520, {
      title: "Recon standard output",
    }),
    node("review", "output", 1420, 160, {
      title: "Needs manual review (5xx)",
    }),
  ];
  const edges = [
    edge("start", "target", "out", "in"),
    edge("target", "scope"),
    edge("scope", "subfinder"),
    edge("scope", "amass"),
    edge("scope", "crtsh"),
    edge("scope", "gau"),
    edge("scope", "paramspider"),
    edge("subfinder", "merge-subs", "out", "a"),
    edge("amass", "merge-subs", "out", "b"),
    edge("crtsh", "merge-subs", "out", "c"),
    edge("merge-subs", "httpx"),
    edge("httpx", "condition"),
    edge("condition", "katana", "false", "in"),
    edge("condition", "review", "true", "in"),
    edge("katana", "merge-urls", "out", "a"),
    edge("gau", "merge-urls", "out", "b"),
    edge("paramspider", "merge-urls", "out", "c"),
    edge("merge-urls", "report"),
  ];
  return { nodes, edges };
}

function signalHunterGraph(): FlowGraph {
  const nodes = [
    node("start", "start", 0, 120),
    node("target", "target-input", 0, 260, { targets: "example.com" }),
    node("scope", "scope-guard", 0, 420, {
      allow: "*.example.com",
      deny: "",
    }),
    node("crtsh", "crt-sh", 300, 420),
    node("httpx", "httpx", 560, 420),
    node("loop", "loop", 820, 420, {
      maxIterations: 50,
      concurrency: 3,
    }),
    node("linkfinder", "linkfinder", 1120, 220),
    node("secrets", "secret-scanner", 1120, 380),
    node("headers", "header-analyzer", 1120, 540),
    node("ips", "ip-extractor", 1120, 700),
    node("merge-signals", "merge", 1420, 460),
    node("loop-end", "loop-end", 1680, 460),
    node("baseline", "soft404-baseline", 1940, 460),
    node("diff", "diff-comparator", 2200, 460),
    node("verifier", "secret-live-checker", 2460, 460),
    node("scoring", "scoring-engine", 2720, 460, { threshold: 0.85 }),
    node("verified", "output", 3000, 340, {
      title: "Verified signals",
    }),
    node("review", "output", 3000, 620, {
      title: "Review queue",
    }),
  ];
  const edges = [
    edge("start", "target"),
    edge("target", "scope"),
    edge("scope", "crtsh"),
    edge("crtsh", "httpx"),
    edge("httpx", "loop"),
    edge("loop", "linkfinder", "item", "in"),
    edge("loop", "secrets", "item", "in"),
    edge("loop", "headers", "item", "in"),
    edge("loop", "ips", "item", "in"),
    edge("linkfinder", "merge-signals", "out", "a"),
    edge("secrets", "merge-signals", "out", "b"),
    edge("headers", "merge-signals", "out", "c"),
    edge("ips", "merge-signals", "out", "d"),
    edge("merge-signals", "loop-end"),
    edge("loop-end", "baseline"),
    edge("baseline", "diff"),
    edge("diff", "verifier"),
    edge("verifier", "scoring"),
    edge("scoring", "verified", "verified", "in"),
    edge("scoring", "review", "review", "in"),
  ];
  return { nodes, edges };
}

function fileCheckGraph(): FlowGraph {
  const nodes = [
    node("start", "start", 0, 120),
    node("target", "target-input", 0, 260, { targets: "example.com" }),
    node("scope", "scope-guard", 0, 420, {
      allow: "*.example.com",
      deny: "",
    }),
    node("httpx", "httpx", 300, 420),
    node("git", "git-checker", 600, 260),
    node("env", "env-checker", 600, 420),
    node("backup", "backup-checker", 600, 580),
    node("prober", "path-prober", 600, 740),
    node("merge", "merge", 900, 480),
    node("baseline", "soft404-baseline", 1180, 480),
    node("diff", "diff-comparator", 1440, 480),
    node("git-verify", "git-content-verifier", 1700, 480),
    node("ip-verify", "ip-verifier", 1960, 480),
    node("scoring", "scoring-engine", 2220, 480, { threshold: 0.85 }),
    node("verified", "output", 2500, 360, {
      title: "Verified exposed files",
    }),
    node("review", "output", 2500, 620, { title: "Review queue" }),
  ];
  const edges = [
    edge("start", "target"),
    edge("target", "scope"),
    edge("scope", "httpx"),
    edge("httpx", "git"),
    edge("httpx", "env"),
    edge("httpx", "backup"),
    edge("httpx", "prober"),
    edge("git", "merge", "out", "a"),
    edge("env", "merge", "out", "b"),
    edge("backup", "merge", "out", "c"),
    edge("prober", "merge", "out", "d"),
    edge("merge", "baseline"),
    edge("baseline", "diff"),
    edge("diff", "git-verify"),
    edge("git-verify", "ip-verify"),
    edge("ip-verify", "scoring"),
    edge("scoring", "verified", "verified", "in"),
    edge("scoring", "review", "review", "in"),
  ];
  return { nodes, edges };
}

export const TEMPLATE_LIBRARY: TemplateSeed[] = [
  {
    id: "tpl-recon-standard",
    name: "Recon Standar",
    description:
      "Subfinder + Amass + crt.sh, merge, liveness via httpx, crawl with Katana and historical URLs.",
    category: "Recon",
    icon: "Radar",
    graph: reconGraph(),
  },
  {
    id: "tpl-signal-hunter",
    name: "Signal Hunter",
    description:
      "Loop across responses, extract secrets/links/headers/internal IPs, then soft-404 diff and weighted scoring.",
    category: "Anti-FP",
    icon: "KeyRound",
    graph: signalHunterGraph(),
  },
  {
    id: "tpl-targeted-files",
    name: "Targeted File Check",
    description:
      "Probe .git, .env, backups and custom paths, validate content, baseline soft-404 pages and score.",
    category: "Exposure",
    icon: "FolderGit2",
    graph: fileCheckGraph(),
  },
];
