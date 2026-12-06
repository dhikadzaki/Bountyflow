import { connection } from "next/server";
import { json } from "@/lib/server/api";
import { listRuns } from "@/lib/server/db";

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const flowId = url.searchParams.get("flowId") ?? undefined;
  const limit = Number(url.searchParams.get("limit") ?? 30);
  return json({ runs: listRuns(flowId, Math.min(100, Math.max(1, limit))) });
}
