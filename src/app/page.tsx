"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Clock,
  FlaskConical,
  Loader2,
  Play,
  Plus,
  Radar,
  ShieldCheck,
  TriangleAlert,
  Waypoints,
  Wrench,
} from "lucide-react";
import { api, fmtDuration, timeAgo } from "@/lib/client";
import { signalMeta } from "@/lib/signals";
import { useText } from "@/components/language";
import type {
  FindingRecord,
  RunSummary,
  SignalStats,
} from "@/lib/types";
import {
  Badge,
  Empty,
  Kpi,
  Meter,
  PageHeader,
  SectionTitle,
  StatusPill,
} from "@/components/ui";

interface StatsResponse {
  runtime?: {
    available: boolean;
    reason: string | null;
    serverVersion: string | null;
    image: string;
    network: string | null;
    networkPolicy:
      | "not-required"
      | "configured-unverified"
      | "verified-deny-external";
  };
  flows: number;
  runsByStatus: Record<string, number>;
  findingsByState: Record<string, number>;
  totalFindings: number;
  signalStats: (SignalStats & { badge: string; color: string })[];
  recentRuns: RunSummary[];
  recentFindings: FindingRecord[];
  tools: { binary: string; available: boolean }[];
}

export default function DashboardPage() {
  const t = useText();
  const router = useRouter();
  const [data, setData] = useState<StatsResponse | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api<StatsResponse>("/api/stats");
      setData(result);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load stats");
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const activeRuns = useMemo(() => {
    if (!data) return 0;
    return (
      (data.runsByStatus.running ?? 0) +
      (data.runsByStatus.queued ?? 0) +
      (data.runsByStatus.awaiting_approval ?? 0)
    );
  }, [data]);

  useEffect(() => {
    if (!activeRuns) return;
    const timer = setInterval(() => void load(), 2500);
    return () => clearInterval(timer);
  }, [activeRuns, load]);

  async function newFlow(templateId?: string) {
    setCreating(true);
    try {
      const { flow } = await api<{ flow: { id: string } }>(
        templateId
          ? `/api/templates/${templateId}/fork`
          : "/api/flows",
        {
          method: "POST",
          body: JSON.stringify(
            templateId ? {} : { name: "Untitled workflow" },
          ),
        },
      );
      router.push(`/flows/${flow.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workflow");
      setCreating(false);
    }
  }

  const verified = data?.findingsByState.verified ?? 0;
  const review = data?.findingsByState.review ?? 0;
  const filtered =
    (data?.findingsByState.filtered ?? 0) +
    (data?.findingsByState.false_positive ?? 0);
  const precision =
    data && data.totalFindings > 0 ? verified / data.totalFindings : 0;
  const toolsMissing = data?.tools.filter((tool) => !tool.available) ?? [];

  return (
    <div className="mx-auto max-w-7xl px-5 py-7 lg:px-8">
      <PageHeader
        eyebrow="Signal board"
        title="Precision over noise."
        description="Visual recon pipelines with deterministic anti-false-positive gates, scope enforcement and a tamper-evident audit trail."
        actions={
          <>
            <button
              type="button"
              onClick={() => newFlow("tpl-recon-standard")}
              disabled={creating}
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-white/5 px-3 py-2 text-sm text-slate-200 transition hover:bg-white/10 disabled:opacity-60"
            >
              <FlaskConical className="h-4 w-4" />
              {t("Start from recon", "Gunakan templat pemetaan")}
            </button>
            <button
              type="button"
              onClick={() => newFlow()}
              disabled={creating}
              className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/15 px-3 py-2 text-sm font-medium text-cyan-100 transition hover:bg-cyan-400/25 disabled:opacity-60"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {t("New workflow")}
            </button>
          </>
        }
      />

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
          <TriangleAlert className="h-4 w-4" /> {error}
        </div>
      )}

      {!data ? (
        <div className="mt-10 flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("Loading signal board…", "Memuat dasbor…")}
        </div>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Kpi
              label="Verified"
              value={verified}
              hint={`${Math.round(precision * 100)}% ${t("signal precision", "presisi sinyal")}`}
              tone="good"
            />
            <Kpi label="In review" value={review} hint="human triage queue" tone="warn" />
            <Kpi
              label="Filtered / FP"
              value={filtered}
              hint="soft-404 + baseline gates"
            />
            <Kpi
              label="Active runs"
              value={activeRuns}
              hint={activeRuns ? "engine busy" : "idle"}
              tone="info"
            />
            <Kpi label="Workflows" value={data.flows} hint="versioned graphs" />
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-3">
            <div className="card p-4 lg:col-span-2">
              <SectionTitle
                title="Signal classes"
                hint="Verified ratio per finding class across all runs"
                action={
                  <Link
                    href="/flows"
                    className="text-[11px] text-cyan-300 hover:text-cyan-200"
                  >
                    {t("Browse workflows ↗", "Lihat alur kerja ↗")}
                  </Link>
                }
              />
              {data.signalStats.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center">
                  <Radar className="mx-auto h-6 w-6 text-slate-600" />
                  <p className="mt-2 text-sm text-slate-300">{t("No signals yet", "Belum ada sinyal")}</p>
                  <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
                    {t("Verified signal classes will appear here.", "Jenis sinyal terverifikasi akan muncul di sini.")}
                  </p>
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => newFlow("tpl-targeted-files")}
                      className="rounded-md border border-line bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
                    >
                      {t("Targeted file check", "Pemeriksaan berkas")}
                    </button>
                    <button
                      type="button"
                      onClick={() => newFlow("tpl-signal-hunter")}
                      className="rounded-md border border-line bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
                    >
                      {t("Signal hunter", "Pencarian sinyal")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {data.signalStats.map((stat) => {
                    const meta = signalMeta(stat.signalType);
                    return (
                      <Link
                        key={stat.signalType}
                        href={`/findings?signal=${stat.signalType}`}
                        className="group flex items-center gap-3"
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ background: meta.color }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-3">
                            <span className="truncate text-xs font-medium text-slate-200">
                              {meta.title}
                            </span>
                            <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
                              {stat.verified}/{stat.total} {t("verified")}
                            </span>
                          </div>
                          <div className="mt-1">
                            <Meter
                              value={stat.total ? stat.verified / stat.total : 0}
                              className="bg-emerald-400/70"
                            />
                          </div>
                        </div>
                        <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-slate-400">
                          {stat.total ? Math.round((stat.verified / stat.total) * 100) : 0}%
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="card p-4">
              <SectionTitle
                title="Engine health"
                hint="Binaries discovered on this host"
                action={
                  <Badge
                    className={
                      toolsMissing.length
                        ? "border-amber-400/30 bg-amber-400/10 text-amber-200"
                        : "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
                    }
                  >
                    {data.tools.length - toolsMissing.length}/{data.tools.length}
                  </Badge>
                }
              />
              {data.runtime && (
                <div className={`mb-3 rounded-md border px-3 py-2 text-[11px] ${
                  data.runtime.available
                    ? "border-emerald-400/30 bg-emerald-400/5 text-emerald-200"
                    : "border-amber-400/30 bg-amber-400/5 text-amber-200"
                }`}>
                  <strong>{data.runtime.available ? t("Docker ready", "Docker siap") : t("Docker unavailable", "Docker tidak tersedia")}</strong>
                  {!data.runtime.available && data.runtime.reason ? (
                    <span className="ml-2">{data.runtime.reason}</span>
                  ) : null}
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {data.tools.map((tool) => (
                  <span
                    key={tool.binary}
                    className={`rounded-md border px-2 py-1 font-mono text-[10px] ${
                      tool.available
                        ? "border-line bg-white/[0.02] text-slate-300"
                        : "border-review/30 bg-review/5 text-yellow-200"
                    }`}
                  >
                    {tool.binary}
                  </span>
                ))}
              </div>
              <div className="mt-4 space-y-2 border-t border-line pt-3 text-[11px] text-slate-500">
                <p className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                   {t("Scope controls", "Kontrol cakupan")}
                </p>
                <p className="flex items-center gap-2">
                  <FingerprintIcon />
                   {t("SHA-256 audit trail", "Jejak audit SHA-256")}
                </p>
                <p className="flex items-center gap-2">
                  <Wrench className="h-3.5 w-3.5 text-slate-400" />
                   {t("Custom nodes with typed ports", "Simpul khusus dengan port bertipe")}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-5">
            <div className="card p-4 lg:col-span-3">
              <SectionTitle
                title="Recent runs"
                hint="Execution history across all workflows"
                action={
                  <Link
                    href="/flows"
                    className="text-[11px] text-cyan-300 hover:text-cyan-200"
                  >
                    {t("All flows ↗", "Semua alur ↗")}
                  </Link>
                }
              />
              {data.recentRuns.length === 0 ? (
                <Empty
                  icon={<Play className="h-6 w-6" />}
                  title="No runs yet"
                  body="Open a workflow, set a target and execute it. Node timings, tool output and findings are recorded per run."
                  action={
                    <Link
                      href="/flows"
                      className="rounded-md border border-cyan-400/30 bg-cyan-400/10 px-3 py-1.5 text-[11px] text-cyan-200 hover:bg-cyan-400/20"
                    >
                       {t("Choose a workflow", "Pilih alur kerja")}
                    </Link>
                  }
                />
              ) : (
                <div className="divide-y divide-white/5">
                  {data.recentRuns.map((run) => (
                    <Link
                      key={run.id}
                      href={`/runs/${run.id}`}
                      className="flex items-center gap-3 py-2.5 text-xs transition hover:bg-white/[0.03]"
                    >
                      <StatusPill status={run.status} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-slate-200">
                          {run.flowName}
                          <span className="ml-2 font-mono text-[10px] text-slate-500">
                            {run.target}
                          </span>
                        </p>
                        <p className="text-[10px] text-slate-500">
                          v{run.flowVersion} · {timeAgo(run.startedAt ?? undefined)} ·{" "}
                           {run.findingCount ?? 0} {t("findings", "temuan")}
                        </p>
                      </div>
                      <span className="shrink-0 text-[10px] tabular-nums text-slate-500">
                        {fmtDuration(run.startedAt, run.finishedAt)}
                      </span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div className="card p-4 lg:col-span-2">
              <SectionTitle
                title="Verified findings"
                hint="Strongest signal scores first; inspect evidence coverage"
              />
              {data.recentFindings.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-xs text-slate-500">
                   {t("Verified findings will appear here with their scores and evidence.", "Temuan terverifikasi akan tampil di sini beserta skor dan buktinya.")}
                </p>
              ) : (
                <div className="space-y-2">
                  {data.recentFindings.map((finding) => {
                    const meta = signalMeta(finding.signalType);
                    return (
                      <Link
                        key={finding.id}
                        href={`/findings/${finding.id}`}
                        className="block rounded-lg border border-line bg-white/[0.02] p-2.5 transition hover:border-cyan-400/30 hover:bg-white/[0.05]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge className={meta.badge}>{meta.title}</Badge>
                          <span className="font-mono text-[11px] text-emerald-300">
                            {(finding.score * 100).toFixed(0)}
                          </span>
                        </div>
                        <p className="mt-1.5 truncate text-xs text-slate-300">
                          {finding.title}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                          {finding.target}
                        </p>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <Link
              href="/flows"
              className="card group flex items-center gap-3 px-4 py-3 transition hover:border-cyan-400/30"
            >
              <Waypoints className="h-5 w-5 text-cyan-300" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-200">{t("Workflows")}</p>
                <p className="text-[11px] text-slate-500">
                  {t("Build and version DAGs", "Susun alur dan simpan versinya")}
                </p>
              </div>
              <ArrowUpRight className="h-4 w-4 text-slate-600 group-hover:text-cyan-300" />
            </Link>
            <Link
              href="/tools/custom"
              className="card group flex items-center gap-3 px-4 py-3 transition hover:border-cyan-400/30"
            >
              <Wrench className="h-5 w-5 text-emerald-300" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-200">{t("Custom tools")}</p>
                <p className="text-[11px] text-slate-500">
                  {t("Manage your tools", "Kelola alat Anda")}
                </p>
              </div>
              <ArrowUpRight className="h-4 w-4 text-slate-600 group-hover:text-cyan-300" />
            </Link>
            <div className="card flex items-center gap-3 px-4 py-3">
              <Activity className="h-5 w-5 text-amber-300" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-200">{t("Audit chain", "Rantai audit")}</p>
                <p className="text-[11px] text-slate-500">
                  {t("Per-run history", "Riwayat setiap eksekusi")}
                </p>
              </div>
              <Clock className="h-4 w-4 text-slate-600" />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function FingerprintIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-cyan-300" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M12 3a9 9 0 0 0-9 9v3" strokeLinecap="round" />
      <path d="M21 12a9 9 0 0 0-9-9" strokeLinecap="round" />
      <path d="M6 12a6 6 0 0 1 12 0v2a7 7 0 0 1-1 3.5" strokeLinecap="round" />
      <path d="M9 12a3 3 0 0 1 6 0v3a8 8 0 0 1-.8 3.5" strokeLinecap="round" />
      <path d="M12 12v4a10 10 0 0 1-.6 3.4" strokeLinecap="round" />
    </svg>
  );
}
