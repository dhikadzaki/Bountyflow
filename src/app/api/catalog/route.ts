import { connection } from "next/server";
import { json } from "@/lib/server/api";
import { BUILTIN_NODES } from "@/lib/catalog";
import { CATEGORY_META, DATA_TYPES } from "@/lib/types";

export async function GET() {
  await connection();
  return json({
    nodes: BUILTIN_NODES,
    dataTypes: DATA_TYPES,
    categories: CATEGORY_META,
  });
}
