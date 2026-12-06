import { connection } from "next/server";
import { json } from "@/lib/server/api";
import { listTemplates } from "@/lib/server/db";

export async function GET() {
  await connection();
  const templates = listTemplates().map((template) => ({
    id: template.id,
    name: template.name,
    description: template.description,
    category: template.category,
    icon: template.icon,
    nodeCount: template.graph.nodes.length,
    createdAt: template.createdAt,
  }));
  return json({ templates });
}
