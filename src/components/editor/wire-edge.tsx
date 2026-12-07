"use client";

import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useNodes,
  useReactFlow,
  useViewport,
  type EdgeProps,
} from "@xyflow/react";
import { X } from "lucide-react";
import { useContext } from "react";
import { useText } from "@/components/language";
import { DATA_TYPES } from "@/lib/types";
import type { BuilderNodeData } from "./canvas-node";
import { EditorCatalogContext } from "./catalog-context";

export function WireEdge({
  id,
  source,
  sourceHandleId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
}: EdgeProps) {
  const t = useText();
  const nodes = useNodes();
  const { definitions } = useContext(EditorCatalogContext);
  const { deleteElements } = useReactFlow();
  const { zoom } = useViewport();
  const sourceNode = nodes.find((node) => node.id === source);
  const nodeType = (sourceNode?.data as BuilderNodeData | undefined)?.nodeType;
  const definition = nodeType ? definitions.get(nodeType) : undefined;
  const port = definition?.outputs.find(
    (item) => item.id === (sourceHandleId ?? "out"),
  );
  const color = DATA_TYPES[port?.type ?? "any"]?.color ?? DATA_TYPES.any.color;

  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.32,
  });

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        interactionWidth={28}
        style={{
          stroke: selected ? "#e0f2fe" : color,
          strokeWidth: selected ? 2.4 : 1.55,
          strokeLinecap: "round",
          opacity: selected ? 1 : 0.62,
          filter: selected
            ? `drop-shadow(0 0 4px ${color}) drop-shadow(0 0 10px ${color}66)`
            : `drop-shadow(0 0 2.5px ${color}44)`,
        }}
      />
      {selected && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-auto absolute"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(${1 / zoom})`,
              zIndex: 1001,
            }}
          >
            <button
              type="button"
              onClick={() => void deleteElements({ edges: [{ id }] })}
              title={t("Disconnect wire", "Lepas kabel")}
              aria-label={t("Disconnect wire", "Lepas kabel")}
              className="grid h-5 w-5 place-items-center rounded-full border border-white/20 bg-[#0b1220] text-slate-400 shadow-[0_4px_14px_rgba(0,0,0,0.55)] transition hover:border-rose-300/50 hover:text-rose-200"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
