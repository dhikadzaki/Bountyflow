import { connection } from "next/server";
import { json } from "@/lib/server/api";
import { getDb, getSignalStats, listFindings } from "@/lib/server/db";
import { signalMeta } from "@/lib/signals";

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? undefined;
  const signalType = url.searchParams.get("signal") ?? undefined;
  const query = url.searchParams.get("q") ?? undefined;
  const runId = url.searchParams.get("runId") ?? undefined;
  const limit = Number(url.searchParams.get("limit") ?? 100);
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const result = listFindings({
    state,
    signalType,
    query,
    runId,
    limit: Math.min(500, Math.max(1, limit)),
    offset: Math.max(0, offset),
  });
  const counts = getDb()
    .prepare(`SELECT state, COUNT(*) AS count FROM findings GROUP BY state`)
    .all() as unknown as { state: string; count: number }[];
  const byState: Record<string, number> = {};
  for (const row of counts) byState[row.state] = row.count;
  const stats = getSignalStats().map((stat) => ({
    ...stat,
    title: signalMeta(stat.signalType).title,
    badge: signalMeta(stat.signalType).badge,
  }));
  return json({ ...result, counts: byState, stats });
}
