"use client";

import { createContext } from "react";
import type { NodeDefinition } from "@/lib/types";

export interface NodeRunBadge {
  status: string;
  iteration: number;
  durationMs: number | null;
  nodeRunId: string;
}

export interface EditorCatalogValue {
  definitions: Map<string, NodeDefinition>;
  runs: Map<string, NodeRunBadge>;
}

export const EditorCatalogContext = createContext<EditorCatalogValue>({
  definitions: new Map(),
  runs: new Map(),
});
