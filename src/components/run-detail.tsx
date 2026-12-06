"use client";
import { useText } from "./language";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Fingerprint,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { api, cn, fmtDate, fmtDuration } from "@/lib/client";
import { signalMeta } from "@/lib/signals";
import type {
  FindingRecord,
  FlowGraph,
  NodeRunRecord,
  RunEvent,
  RunSummary,
} from "@/lib/types";
import {
  Badge,
  Empty,
  StatusPill,
} from "@/components/ui";

interface RunResponse {
  run: RunSummary;
  graph: FlowGraph | null;
  nodeRuns: NodeRunRecord[];
  events: RunEvent[];
  findings: FindingRecord[];
  artifacts: {
    id: string;
    nodeId: string;
    kind: string;
    path: string;
    meta: Record<string, unknown>;
    createdAt: number;
  }[];
  approvals: Record<string, string>;
  audit: { ok: boolean; checked: number; brokenAt: string | null };
  pendingApproval: NodeRunRecord | null;
}

const TABS = ["Timeline", "Nodes", "Findings", "Audit"] as const;
type Tab = (typeof TABS)[number];

export function RunDetail({ runId }: { runId: string }) {
  const t = useText();
  const router = useRouter();
  const [data, setData] = useState<RunResponse | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("Timeline");
  const [note, setNote] = useState("");
  const [acting, setActing] = useState(false);
  const [runningFrom, setRunningFrom] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      const response = await api<RunResponse>(`/api/runs/${runId}`);
      setData(response);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load run");
    }
  }, [runId]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const status = data?.run.status;
  useEffect(() => {
    if (!status) return;
    if (!["queued", "running", "awaiting_approval"].includes(status)) return;
    const timer = setInterval(() => void load(), 1600);
    return () => clearInterval(timer);
  }, [status, load]);

  const nodeLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of data?.graph?.nodes ?? []) {
      map.set(node.id, node.data.label || node.data.nodeType);
    }
    return map;
  }, [data?.graph]);

  async function act(path: string, body?: unknown) {
    setActing(true);
    try {
      await api(`/api/runs/${runId}/${path}`, {
        method: "POST",
        body: JSON.stringify(body ?? {}),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setActing(false);
    }
  }

  async function decide(decision: "approved" | "rejected") {
    if (!data?.pendingApproval) return;
    setActing(true);
    try {
      await api(`/api/runs/${runId}/approve`, {
        method: "POST",
        body: JSON.stringify({
          nodeId: data.pendingApproval.nodeId,
          decision,
          note,
        }),
      });
      if (decision === "approved") {
        await api(`/api/runs/${runId}/resume`, { method: "POST" }).catch(
          () => undefined,
        );
      }
      setNote("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
    } finally {
      setActing(false);
    }
  }

  async function runFrom(nodeId: string) {
    setRunningFrom(nodeId);
    try {
      const response = await api<{ run: RunSummary }>(
        `/api/runs/${runId}/run-from`,
        {
          method: "POST",
          body: JSON.stringify({ nodeId }),
        },
      );
      router.push(`/runs/${response.run.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Run-from failed");
      setRunningFrom(null);
    }
  }

  function downloadJson() {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `bountyflow-run-${runId}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  if (!data) {
    return (
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-5 py-10 text-sm text-slate-500">
        {error ? (
          <>
            <AlertTriangle className="h-4 w-4 text-rose-300" /> {error}
          </>
        ) : (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Loading run…
          </>
        )}
      </div>
    );
  }

  const { run, graph } = data;
  const active = ["queued", "running"].includes(run.status);
  const scope = run.scope;

  return (
    <div className="mx-auto max-w-7xl px-5 py-6 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href={`/flows/${run.flowId}`}
            className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-300"
          >
            <ArrowLeft className="h-3 w-3" /> {t("Workflow editor", "Editor alur kerja")}
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-semibold tracking-tight text-slate-100">
              {run.flowName}
            </h1>
            <StatusPill status={run.status} />
            <Badge className="border-slate-500/30 bg-slate-500/10 font-mono text-slate-400">
              v{run.flowVersion}
            </Badge>
          </div>
          <p className="mt-1 font-mono text-xs text-cyan-200/80">{run.target}</p>
          <p className="mt-0.5 font-mono text-[10px] text-slate-600">
            run {run.id}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadJson}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
          >
            <Download className="h-3.5 w-3.5" /> {t("Export JSON", "Ekspor JSON")}
          </button>
          {active && (
            <button
              type="button"
              onClick={() => void act("cancel")}
              disabled={acting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-400/10 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-400/20 disabled:opacity-50"
            >
              <Ban className="h-3.5 w-3.5" /> {t("Cancel", "Batalkan")}
            </button>
          )}
          {!active && run.status !== "completed" && (
            <button
              type="button"
              onClick={() => void act("resume")}
              disabled={acting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-2.5 py-1.5 text-xs text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" /> {t("Resume", "Lanjutkan")}
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" /> {t("Refresh", "Segarkan")}
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
          <AlertTriangle className="h-4 w-4" /> {error}
          <button
            type="button"
            onClick={() => setError("")}
            className="ml-auto text-rose-300/70 hover:text-rose-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {data.pendingApproval && (
        <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-300" />
            <p className="text-sm text-amber-100">
              {t("Human approval required for", "Persetujuan diperlukan untuk")} {" "}
              <span className="font-mono">
                {nodeLabels.get(data.pendingApproval.nodeId) ??
                  data.pendingApproval.nodeId}
              </span>{" "}
              <span className="text-amber-300/70">
                ({data.pendingApproval.nodeType})
              </span>
            </p>
          </div>
          <p className="mt-1 text-[11px] text-amber-200/70">
            {t("The engine is paused. Confirm scope and authorization before continuing.", "Mesin dijeda. Periksa cakupan dan izin sebelum melanjutkan.")}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t("Decision note (optional)", "Catatan keputusan (opsional)")}
              className="min-w-48 flex-1 rounded-md border border-amber-400/20 bg-black/20 px-2 py-1.5 text-xs text-amber-50 outline-none placeholder:text-amber-200/40 focus:border-amber-300/40"
            />
            <button
              type="button"
              disabled={acting}
              onClick={() => void decide("approved")}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-400/30 bg-emerald-400/15 px-3 py-1.5 text-xs text-emerald-100 hover:bg-emerald-400/25 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" /> {t("Approve & continue", "Setujui dan lanjutkan")}
            </button>
            <button
              type="button"
              disabled={acting}
              onClick={() => void decide("rejected")}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-400/30 bg-rose-400/10 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-400/20 disabled:opacity-50"
            >
              <Ban className="h-3.5 w-3.5" /> {t("Reject", "Tolak")}
            </button>
          </div>
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
        <Metric label="Started" value={fmtDate(run.startedAt)} />
        <Metric
          label="Duration"
          value={fmtDuration(run.startedAt, run.finishedAt)}
        />
        <Metric
          label="Findings"
          value={`${run.findingCount ?? 0}`}
          hint={`${run.verifiedCount ?? 0} verified`}
          tone="text-emerald-300"
        />
        <Metric
          label="Scope"
          value={`${scope.allow.length} allow`}
          hint={`${scope.deny.length} deny`}
        />
        <Metric
          label="Concurrency"
          value={`${run.config.concurrency}`}
          hint={`${run.config.timeoutSec}s timeout`}
        />
        <Metric
          label="Parent"
          value={
            run.parentRunId ? (
              <Link
                href={`/runs/${run.parentRunId}`}
                className="text-cyan-300 hover:text-cyan-200"
              >
                fork ↗
              </Link>
            ) : (
              "—"
            )
          }
          hint={run.runFromNode ? `from ${run.runFromNode}` : undefined}
        />
      </div>

      {run.error && (
        <div className="mt-3 rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 font-mono text-[11px] text-rose-300">
          {run.error}
        </div>
      )}

      <div className="mt-5 flex items-center gap-1 border-b border-line">
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setTab(item)}
            className={cn(
              "relative px-3 py-2 text-xs transition",
              tab === item
                ? "text-cyan-200"
                : "text-slate-500 hover:text-slate-300",
            )}
          >
            {t(item)}
            {item === "Nodes" && (
              <span className="ml-1.5 text-[10px] text-slate-600">
                {data.nodeRuns.length}
              </span>
            )}
            {item === "Findings" && (
              <span className="ml-1.5 text-[10px] text-slate-600">
                {data.findings.length}
              </span>
            )}
            {tab === item && (
              <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-cyan-300" />
            )}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {tab === "Timeline" && <Timeline events={data.events} />}
        {tab === "Nodes" && (
          <Nodes
            nodeRuns={data.nodeRuns}
            nodeLabels={nodeLabels}
            expanded={expanded}
            onToggle={(id) =>
              setExpanded((current) => ({ ...current, [id]: !current[id] }))
            }
            onRunFrom={(nodeId) => void runFrom(nodeId)}
            runningFrom={runningFrom}
            graph={graph}
          />
        )}
        {tab === "Findings" && <Findings findings={data.findings} />}
        {tab === "Audit" && (
          <Audit
            audit={data.audit}
            nodeRuns={data.nodeRuns}
            approvals={data.approvals}
            artifacts={data.artifacts}
            nodeLabels={nodeLabels}
          />
        )}
      </div>
    </div>
  );
}

function Metric({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: string;
}) {
  const t = useText();
  return (
    <div className="rounded-lg border border-line bg-white/[0.02] px-3 py-2">
      <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">
        {t(label)}
      </p>
      <p className={cn("mt-0.5 truncate text-sm text-slate-200", tone)}>
        {value}
      </p>
      {hint && <p className="truncate text-[10px] text-slate-600">{hint}</p>}
    </div>
  );
}

function Timeline({ events }: { events: RunEvent[] }) {
  if (events.length === 0) {
    return (
      <Empty
        icon={<Terminal className="h-6 w-6" />}
        title="No events yet"
        body="The engine writes a timestamped event for every node transition, tool invocation and verification decision."
      />
    );
  }
  return (
    <div className="card overflow-hidden">
      {[...events].reverse().map((event) => (
        <div
          key={event.seq}
          className="flex gap-3 border-b border-white/5 px-3 py-2 text-[11px] last:border-b-0"
        >
          <span className="w-16 shrink-0 font-mono text-slate-600">
            {new Date(event.ts).toLocaleTimeString()}
          </span>
          <span
            className={cn(
              "w-14 shrink-0 font-mono uppercase",
              event.level === "error"
                ? "text-rose-400"
                : event.level === "warn"
                  ? "text-amber-400"
                  : event.level === "success"
                    ? "text-emerald-400"
                    : "text-cyan-400/80",
            )}
          >
            {event.level}
          </span>
          <span className="min-w-0 flex-1 break-words text-slate-300">
            {event.message}
          </span>
          {event.nodeId && (
            <span className="hidden shrink-0 font-mono text-[10px] text-slate-600 sm:block">
              {event.nodeId}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function Nodes({
  nodeRuns,
  nodeLabels,
  expanded,
  onToggle,
  onRunFrom,
  runningFrom,
  graph,
}: {
  nodeRuns: NodeRunRecord[];
  nodeLabels: Map<string, string>;
  expanded: Record<string, boolean>;
  onToggle: (id: string) => void;
  onRunFrom: (nodeId: string) => void;
  runningFrom: string | null;
  graph: FlowGraph | null;
}) {
  if (nodeRuns.length === 0) {
    return (
      <Empty
        icon={<Terminal className="h-6 w-6" />}
        title="No node runs"
        body="Node-level input, output, stdout/stderr and audit hash are recorded when a node executes."
      />
    );
  }
  const ordered = [...nodeRuns].sort((a, b) => a.startedAt - b.startedAt);
  return (
    <div className="space-y-2">
      {ordered.map((record) => {
        const open = Boolean(expanded[record.id]);
        return (
          <div
            key={record.id}
            className="card overflow-hidden"
          >
            <div
              role="button"
              tabIndex={0}
              onClick={() => onToggle(record.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onToggle(record.id);
                }
              }}
              className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left"
            >
              {open ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              )}
              <StatusPill status={record.status} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs text-slate-200">
                  {nodeLabels.get(record.nodeId) ?? record.nodeId}
                  {record.iteration > 0 && (
                    <span className="ml-1 text-[10px] text-slate-500">
                      iteration {record.iteration + 1}
                    </span>
                  )}
                </p>
                <p className="font-mono text-[10px] text-slate-600">
                  {record.nodeType} · {record.nodeId}
                </p>
              </div>
              {record.exitCode !== null && (
                <span
                  className={cn(
                    "font-mono text-[10px]",
                    record.exitCode === 0 ? "text-emerald-400" : "text-rose-400",
                  )}
                >
                  exit {record.exitCode}
                </span>
              )}
              <span className="shrink-0 text-[10px] tabular-nums text-slate-500">
                {fmtDuration(record.startedAt, record.finishedAt)}
              </span>
              <span
                role="button"
                tabIndex={0}
                onClick={(event) => {
                  event.stopPropagation();
                  onRunFrom(record.nodeId);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.stopPropagation();
                    onRunFrom(record.nodeId);
                  }
                }}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-white/5 px-1.5 py-1 text-[10px] text-slate-400 hover:border-cyan-400/30 hover:text-cyan-200",
                  runningFrom === record.nodeId && "opacity-50",
                )}
              >
                {runningFrom === record.nodeId ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
                from here
              </span>
            </div>
            {open && (
              <div className="border-t border-line px-3 py-2">
                <div className="grid gap-3 lg:grid-cols-2">
                  <Block title="Input" value={record.input} />
                  <Block title="Output" value={record.output} />
                </div>
                {record.stdout && (
                  <div className="mt-3">
                    <p className="mb-1 text-[10px] uppercase tracking-[0.12em] text-slate-500">
                      stdout
                    </p>
                    <pre className="max-h-56 overflow-auto rounded-md border border-line bg-black/30 p-2 font-mono text-[10px] leading-relaxed text-slate-400">
                      {record.stdout}
                    </pre>
                  </div>
                )}
                {record.stderr && (
                  <div className="mt-3">
                    <p className="mb-1 text-[10px] uppercase tracking-[0.12em] text-rose-300/70">
                      stderr
                    </p>
                    <pre className="max-h-56 overflow-auto rounded-md border border-rose-400/20 bg-rose-400/5 p-2 font-mono text-[10px] leading-relaxed text-rose-200/80">
                      {record.stderr}
                    </pre>
                  </div>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[9px] text-slate-600">
                  <span>hash {record.hash?.slice(0, 16) ?? "—"}</span>
                  <span>prev {record.prevHash?.slice(0, 16) ?? "genesis"}</span>
                  {record.checkpoint && (
                    <span className="text-emerald-400/70">checkpoint</span>
                  )}
                  {graph && (
                    <span>
                      loop-aware run-from is available for non-loop nodes
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Block({ title, value }: { title: string; value: unknown }) {
  return (
    <div>
      <p className="mb-1 text-[10px] uppercase tracking-[0.12em] text-slate-500">
        {title}
      </p>
      <pre className="max-h-56 overflow-auto rounded-md border border-line bg-black/30 p-2 font-mono text-[10px] leading-relaxed text-slate-400">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

function Findings({ findings }: { findings: FindingRecord[] }) {
  if (findings.length === 0) {
    return (
      <Empty
        icon={<ShieldCheck className="h-6 w-6" />}
        title="No findings"
        body="Either no signals were verified, or every candidate was filtered by baseline/differential gates."
      />
    );
  }
  return (
    <div className="grid gap-2 md:grid-cols-2">
      {findings.map((finding) => {
        const meta = signalMeta(finding.signalType);
        return (
          <Link
            key={finding.id}
            href={`/findings/${finding.id}`}
            className="card block p-3 transition hover:border-cyan-400/30"
          >
            <div className="flex items-center justify-between gap-2">
              <Badge className={meta.badge}>{meta.title}</Badge>
              <div className="flex items-center gap-1.5">
                <StatusPill status={finding.state} />
                <span className="text-xs font-semibold text-emerald-300">
                  {(finding.score * 100).toFixed(0)}
                </span>
              </div>
            </div>
            <p className="mt-1.5 truncate text-sm text-slate-200">
              {finding.title}
            </p>
            <p className="truncate font-mono text-[10px] text-slate-500">
              {finding.target}
            </p>
            <p className="mt-1 flex items-center gap-1 text-[10px] text-slate-600">
              <ExternalLink className="h-3 w-3" /> evidence, score breakdown,
              replayable request
            </p>
          </Link>
        );
      })}
    </div>
  );
}

function Audit({
  audit,
  nodeRuns,
  approvals,
  artifacts,
  nodeLabels,
}: {
  audit: { ok: boolean; checked: number; brokenAt: string | null };
  nodeRuns: NodeRunRecord[];
  approvals: Record<string, string>;
  artifacts: RunResponse["artifacts"];
  nodeLabels: Map<string, string>;
}) {
  const completed = nodeRuns.filter((record) => record.hash);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-3 lg:col-span-2">
        <div
          className={cn(
            "card flex items-center gap-3 p-3",
            audit.ok ? "border-emerald-400/20" : "border-rose-400/30",
          )}
        >
          <Fingerprint
            className={cn(
              "h-5 w-5",
              audit.ok ? "text-emerald-300" : "text-rose-300",
            )}
          />
          <div>
            <p className="text-sm text-slate-200">
              {audit.ok ? "Audit chain intact" : "Audit chain broken"}
            </p>
            <p className="text-[11px] text-slate-500">
              {audit.checked} hashed completions
              {audit.brokenAt ? ` · broken at ${audit.brokenAt}` : ""}
            </p>
          </div>
        </div>

        <div className="card overflow-hidden">
          <div className="border-b border-line px-3 py-2 text-[10px] uppercase tracking-[0.12em] text-slate-500">
            Hash chain
          </div>
          <div className="divide-y divide-white/5">
            {completed.map((record) => (
              <div key={record.id} className="px-3 py-2 font-mono text-[10px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-slate-300">
                    {nodeLabels.get(record.nodeId) ?? record.nodeId}
                    {record.iteration > 0 && (
                      <span className="text-slate-600"> #{record.iteration + 1}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-slate-600">
                    {fmtDate(record.finishedAt)}
                  </span>
                </div>
                <p className="mt-0.5 break-all text-emerald-300/70">
                  {record.hash}
                </p>
                <p className="break-all text-slate-600">
                  prev {record.prevHash ?? "GENESIS"}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <div className="card p-3">
          <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">
            Human decisions
          </p>
          {Object.keys(approvals).length === 0 ? (
            <p className="mt-2 text-[11px] text-slate-600">No approvals.</p>
          ) : (
            <div className="mt-2 space-y-1.5">
              {Object.entries(approvals).map(([nodeId, decision]) => (
                <div
                  key={nodeId}
                  className="rounded-md border border-line bg-white/[0.02] px-2 py-1.5 text-[10px]"
                >
                  <p className="text-slate-300">
                    {nodeLabels.get(nodeId) ?? nodeId}
                  </p>
                  <p className="font-mono text-emerald-300/80">{decision}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card p-3">
          <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">
            Evidence artifacts
          </p>
          {artifacts.length === 0 ? (
            <p className="mt-2 text-[11px] text-slate-600">No artifacts.</p>
          ) : (
            <div className="mt-2 space-y-1">
              {artifacts.map((artifact) => (
                <div key={artifact.id} className="font-mono text-[10px]">
                  <p className="text-slate-400">{artifact.kind}</p>
                  <p className="break-all text-slate-600">{artifact.path}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
