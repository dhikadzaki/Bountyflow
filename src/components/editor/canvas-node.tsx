"use client";
import { useText } from "@/components/language";

import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import { AlertTriangle, CircleDot, Loader2, ShieldAlert } from "lucide-react";
import { DATA_TYPES } from "@/lib/types";
import type { NodeDefinition } from "@/lib/types";
import { cn } from "@/lib/client";
import { useContext } from "react";
import { EditorCatalogContext, type NodeRunBadge } from "./catalog-context";
import { ToolIcon, toolAccent } from "./tool-icon";

export type BuilderNodeData = {
  nodeType: string;
  label?: string;
  params: Record<string, unknown>;
  note?: string;
};

export type BuilderNode = Node<BuilderNodeData, "workflow">;

const RISK_COLOR: Record<string, string> = {
  safe: "text-slate-500",
  active: "text-cyan-300",
  intrusive: "text-amber-300",
  exploit: "text-rose-300",
};

function StatusBadge({ run }: { run: NodeRunBadge | undefined }) {
  if (!run) return null;
  if (run.status === "running") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-1.5 py-0.5 text-[9px] text-cyan-200">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        {run.iteration > 0 ? `iter ${run.iteration + 1}` : "running"}
      </span>
    );
  }
  if (run.status === "awaiting_approval") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[9px] text-amber-200">
        <ShieldAlert className="h-2.5 w-2.5" /> approval
      </span>
    );
  }
  if (run.status === "failed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/30 bg-rose-400/10 px-1.5 py-0.5 text-[9px] text-rose-200">
        <AlertTriangle className="h-2.5 w-2.5" /> failed
      </span>
    );
  }
  if (run.status === "completed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] text-emerald-200">
        <CircleDot className="h-2.5 w-2.5" />
        {run.durationMs !== null ? `${Math.max(1, Math.round(run.durationMs / 1000))}s` : "done"}
      </span>
    );
  }
  if (run.status === "skipped") {
    return (
      <span className="rounded-full border border-slate-500/30 bg-slate-500/10 px-1.5 py-0.5 text-[9px] text-slate-400">
        skipped
      </span>
    );
  }
  return null;
}

function PortRow({
  id,
  label,
  type,
  side,
}: {
  id: string;
  label: string;
  type: keyof typeof DATA_TYPES;
  side: "left" | "right";
}) {
  const color = DATA_TYPES[type]?.color ?? DATA_TYPES.any.color;
  return (
    <div
      className={cn(
        "relative flex h-[19px] items-center gap-1.5",
        side === "right" && "justify-end",
      )}
      title={`${label} · ${DATA_TYPES[type]?.label ?? "Any"}`}
    >
      <Handle
        id={id}
        type={side === "left" ? "target" : "source"}
        position={side === "left" ? Position.Left : Position.Right}
        style={{
          background: color,
          color,
          left: side === "left" ? -14 : undefined,
          right: side === "right" ? -14 : undefined,
          top: "50%",
          boxShadow: `0 0 0 3px #0b1220, 0 0 0 5px ${color}99, 0 0 14px ${color}`,
        }}
      />
      <span className="text-[9px] font-medium text-slate-400">{label}</span>
    </div>
  );
}

export function WorkflowNode({ data, selected, id }: NodeProps<BuilderNode>) {
  const t = useText();
  const { definitions, runs } = useContext(EditorCatalogContext);
  const definition: NodeDefinition | undefined = definitions.get(data.nodeType);
  const run = runs.get(id);
  if (!definition) {
    return (
      <div className="w-[210px] rounded-xl border border-rose-400/40 bg-[#1a0f13] p-3 text-xs text-rose-200">
         {t("Unknown node", "Simpul tidak dikenal")}: {data.nodeType}
      </div>
    );
  }
  const categoryColor =
    definition.category === "Input & Control"
      ? "#38bdf8"
      : definition.category === "Reconnaissance"
        ? "#34d399"
        : definition.category === "Web Discovery"
          ? "#a3e635"
          : definition.category === "Signal Extraction"
            ? "#fbbf24"
            : definition.category === "Targeted Detector"
              ? "#fb923c"
              : definition.category === "Verification"
                ? "#f472b6"
                : definition.category === "Vuln Scanning"
                  ? "#c084fc"
                  : definition.category === "Exploitation"
                    ? "#f87171"
                    : "#94a3b8";
  const summaryParams = definition.params
    .filter((param) => !param.advanced)
    .slice(0, 2)
    .map((param) => {
      const value = data.params?.[param.key];
      if (value === undefined || value === null || value === "") return null;
      const text = Array.isArray(value)
        ? `${value.length} items`
        : String(value).replace(/\s+/g, " ").slice(0, 28);
      return `${param.label}: ${text}`;
    })
    .filter(Boolean);
  const accent = toolAccent(data.nodeType, categoryColor);

  return (
    <div
      className={cn(
        "w-[228px] overflow-visible rounded-xl border bg-[#0b1220] shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] transition",
        selected
          ? "border-cyan-300/70 ring-1 ring-cyan-300/30"
          : "border-white/10 hover:border-white/20",
        run?.status === "failed" && "border-rose-400/50",
        run?.status === "completed" && "border-emerald-400/30",
        run?.status === "running" && "border-cyan-400/60",
      )}
    >
      <div
        className="flex items-center gap-2 rounded-t-xl border-b border-white/5 px-2.5 py-2"
        style={{
          background: `linear-gradient(90deg, ${accent}18, transparent 68%)`,
        }}
      >
        <span
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border"
          style={{
            borderColor: `${accent}66`,
            color: accent,
            background: `${accent}16`,
            boxShadow: `0 0 16px ${accent}24, inset 0 0 12px ${accent}12`,
          }}
        >
          <ToolIcon icon={definition.icon} type={data.nodeType} size={14} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-semibold leading-tight text-slate-100">
            {data.label || definition.label}
          </p>
          <p
            className="truncate text-[8px] uppercase tracking-[0.12em]"
            style={{ color: `${categoryColor}bb` }}
          >
            {t(definition.category)}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <StatusBadge run={run} />
          {definition.requiresApproval && (
            <span className="text-[8px] text-amber-300/80">{t("approval", "persetujuan")}</span>
          )}
        </div>
      </div>

      {(definition.inputs.length > 0 ||
        definition.outputs.length > 0 ||
        summaryParams.length > 0) && (
        <div className="grid grid-cols-2 gap-x-2 px-2 py-1.5">
          <div>
            {definition.inputs.map((port) => (
              <PortRow
                key={port.id}
                id={port.id}
                label={port.label}
                type={port.type}
                side="left"
              />
            ))}
            {definition.inputs.length === 0 && (
              <span className="text-[8px] text-slate-600">{t("no inputs", "tanpa masukan")}</span>
            )}
          </div>
          <div>
            {definition.outputs.map((port) => (
              <PortRow
                key={port.id}
                id={port.id}
                label={port.label}
                type={port.type}
                side="right"
              />
            ))}
            {definition.outputs.length === 0 && (
              <span className="text-[8px] text-slate-600">{t("no outputs", "tanpa keluaran")}</span>
            )}
          </div>
        </div>
      )}

      {(summaryParams.length > 0 || definition.risk !== "safe") && (
        <div className="flex items-center justify-between gap-2 border-t border-white/5 px-2.5 py-1">
          <div className="min-w-0 flex-1">
            {summaryParams.map((line) => (
              <p
                key={line}
                className="truncate font-mono text-[8px] leading-[13px] text-slate-500"
              >
                {line}
              </p>
            ))}
          </div>
          {definition.risk !== "safe" && (
            <span
              className={cn(
                "shrink-0 text-[8px] uppercase tracking-wide",
                RISK_COLOR[definition.risk],
              )}
            >
              {definition.risk}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
