import { connection } from "next/server";
import { json } from "@/lib/server/api";
import { getDb, getSignalStats, listFindings, listRuns } from "@/lib/server/db";
import { signalMeta } from "@/lib/signals";
import {
  commandsAvailable,
  getDockerRuntimeStatus,
  type DockerRuntimeStatus,
} from "@/lib/server/toolrun";

const TOOL_BINARIES = [
  "subfinder",
  "amass",
  "dnsx",
  "httpx",
  "katana",
  "gau",
  "waybackurls",
  "paramspider",
  "ffuf",
  "gobuster",
  "nmap",
  "masscan",
  "sqlmap",
  "nuclei",
  "curl",
  "git",
  "jq",
  "python3",
];

interface ToolStatus {
  binary: string;
  available: boolean;
}

let cache: { at: number; tools: ToolStatus[] } | null = null;

async function toolStatus(runtime: DockerRuntimeStatus): Promise<ToolStatus[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.tools;
  const available = runtime.available
    ? await commandsAvailable(TOOL_BINARIES)
    : new Set<string>();
  const tools = TOOL_BINARIES.map((binary) => ({
    binary,
    available: available.has(binary),
  }));
  cache = { at: Date.now(), tools };
  return tools;
}

export async function GET() {
  await connection();
  const db = getDb();
  const flows = (
    db.prepare(`SELECT COUNT(*) AS count FROM flows`).get() as { count: number }
  ).count;
  const runCounts = db
    .prepare(`SELECT status, COUNT(*) AS count FROM runs GROUP BY status`)
    .all() as unknown as { status: string; count: number }[];
  const runsByStatus: Record<string, number> = {};
  for (const row of runCounts) runsByStatus[row.status] = row.count;
  const findingCounts = db
    .prepare(`SELECT state, COUNT(*) AS count FROM findings GROUP BY state`)
    .all() as unknown as { state: string; count: number }[];
  const findingsByState: Record<string, number> = {};
  for (const row of findingCounts) findingsByState[row.state] = row.count;
  const stats = getSignalStats().map((stat) => ({
    ...stat,
    title: signalMeta(stat.signalType).title,
    badge: signalMeta(stat.signalType).badge,
    color: signalMeta(stat.signalType).color,
  }));
  const recent = listFindings({ limit: 8, state: "verified" });
  const runtime = await getDockerRuntimeStatus();
  return json({
    runtime,
    flows,
    runsByStatus,
    findingsByState,
    totalFindings: Object.values(findingsByState).reduce((a, b) => a + b, 0),
    signalStats: stats,
    recentRuns: listRuns(undefined, 6),
    recentFindings: recent.items,
    tools: await toolStatus(runtime),
  });
}
