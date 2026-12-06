import { connection } from "next/server";
import { errorJson, json, messageOf, readJson } from "@/lib/server/api";
import {
  createFlow,
  getTemplate,
  listFlows,
  listTemplates,
} from "@/lib/server/db";
import { BUILTIN_MAP } from "@/lib/catalog";
import type { FlowGraph, FlowNode } from "@/lib/types";

function defaultParams(type: string): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  BUILTIN_MAP.get(type)?.params.forEach((param) => {
    params[param.key] = param.default ?? "";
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
  return {
    id,
    type: "workflow",
    position: { x, y },
    data: {
      nodeType: type,
      params: { ...defaultParams(type), ...params },
    },
  };
}

function starterGraph(): FlowGraph {
  return {
    nodes: [
      node("start", "start", 40, 120),
      node("target", "target-input", 40, 300),
      node("scope", "scope-guard", 40, 500),
      node("output", "output", 480, 500),
    ],
    edges: [
      {
        id: "e-start-target",
        source: "start",
        target: "target",
        sourceHandle: "out",
        targetHandle: "in",
      },
      {
        id: "e-target-scope",
        source: "target",
        target: "scope",
        sourceHandle: "out",
        targetHandle: "in",
      },
      {
        id: "e-scope-output",
        source: "scope",
        target: "output",
        sourceHandle: "out",
        targetHandle: "in",
      },
    ],
  };
}

export async function GET() {
  await connection();
  return json({ flows: listFlows(), templates: listTemplates() });
}

export async function POST(request: Request) {
  try {
    const body = await readJson<{
      name?: string;
      description?: string;
      templateId?: string;
      graph?: FlowGraph;
    }>(request);
    let graph: FlowGraph;
    let name = body.name?.trim() || "Untitled workflow";
    let description = body.description?.trim() || "";
    if (body.templateId) {
      const template = getTemplate(body.templateId);
      if (!template) return errorJson("Template not found", 404);
      graph = template.graph;
      if (!body.name) name = `${template.name} (copy)`;
      if (!description) description = template.description;
    } else if (body.graph) {
      graph = body.graph;
    } else {
      graph = starterGraph();
    }
    const flow = createFlow({ name, description, graph });
    return json({ flow }, 201);
  } catch (error) {
    return errorJson(messageOf(error), 400);
  }
}
