import { connection } from "next/server";
import { errorJson, json } from "@/lib/server/api";
import { getFinding, getRun } from "@/lib/server/db";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  await connection();
  const { id } = await context.params;
  const finding = getFinding(id);
  if (!finding) return errorJson("Finding not found", 404);
  return json({ finding, run: getRun(finding.runId) });
}
