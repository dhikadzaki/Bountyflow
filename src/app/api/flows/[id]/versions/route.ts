import { connection } from "next/server";
import { errorJson, json } from "@/lib/server/api";
import { getDb } from "@/lib/server/db";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  await connection();
  const { id } = await context.params;
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT version, hash, message, created_at,
        (SELECT COUNT(*) FROM runs r WHERE r.flow_id = ? AND r.flow_version = v.version) AS run_count
       FROM flow_versions v WHERE flow_id = ? ORDER BY version DESC`,
    )
    .all(id, id) as unknown as {
    version: number;
    hash: string;
    message: string;
    created_at: number;
    run_count: number;
  }[];
  if (rows.length === 0) return errorJson("Flow not found", 404);
  return json({
    versions: rows.map((row) => ({
      version: row.version,
      hash: row.hash,
      message: row.message,
      createdAt: row.created_at,
      runCount: row.run_count,
    })),
  });
}
