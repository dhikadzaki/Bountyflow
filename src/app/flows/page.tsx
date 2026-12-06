"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  FlaskConical,
  Layers,
  Loader2,
  Play,
  Plus,
  Trash2,
  TriangleAlert,
  Waypoints,
} from "lucide-react";
import { api, timeAgo } from "@/lib/client";
import { useText } from "@/components/language";
import type { FlowSummary } from "@/lib/types";
import {
  Badge,
  Empty,
  PageHeader,
  SectionTitle,
  StatusPill,
} from "@/components/ui";

interface TemplateSummary {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  nodeCount: number;
}

interface FlowsResponse {
  flows: FlowSummary[];
  templates: {
    id: string;
    name: string;
    description: string;
    category: string;
    icon: string;
    graph: { nodes: unknown[] };
    createdAt: number;
  }[];
}

export default function FlowsPage() {
  const t = useText();
  const router = useRouter();
  const [data, setData] = useState<FlowsResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api<FlowsResponse>("/api/flows");
      setData(result);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workflows");
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function createBlank() {
    setBusy("new");
    try {
      const { flow } = await api<{ flow: { id: string } }>("/api/flows", {
        method: "POST",
        body: JSON.stringify({ name: "Untitled workflow" }),
      });
      router.push(`/flows/${flow.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create");
      setBusy(null);
    }
  }

  async function fork(templateId: string) {
    setBusy(templateId);
    try {
      const { flow } = await api<{ flow: { id: string } }>(
        `/api/templates/${templateId}/fork`,
        { method: "POST", body: JSON.stringify({}) },
      );
      router.push(`/flows/${flow.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fork template");
      setBusy(null);
    }
  }

  async function remove(flow: FlowSummary) {
    if (!window.confirm(t(`Delete "${flow.name}"? Runs and findings are kept.`, `Hapus "${flow.name}"? Riwayat eksekusi dan temuan tetap disimpan.`))) {
      return;
    }
    setBusy(flow.id);
    try {
      await api(`/api/flows/${flow.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete");
    } finally {
      setBusy(null);
    }
  }

  const templates: TemplateSummary[] =
    data?.templates.map((template) => ({
      id: template.id,
      name: template.name,
      description: template.description,
      category: template.category,
      icon: template.icon,
      nodeCount: template.graph.nodes.length,
    })) ?? [];

  return (
    <div className="mx-auto max-w-7xl px-5 py-7 lg:px-8">
      <PageHeader
        eyebrow="Workflows"
        title="Drag, connect, verify."
        description="Typed nodes and ports. Scope injection at the input layer. Every save creates an immutable graph version."
        actions={
          <button
            type="button"
            onClick={createBlank}
            disabled={busy === "new"}
            className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/15 px-3 py-2 text-sm font-medium text-cyan-100 transition hover:bg-cyan-400/25 disabled:opacity-60"
          >
            {busy === "new" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            {t("New workflow")}
          </button>
        }
      />

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
          <TriangleAlert className="h-4 w-4" /> {error}
        </div>
      )}

      {!data ? (
        <div className="mt-10 flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("Loading workflows…", "Memuat alur kerja…")}
        </div>
      ) : (
        <>
          <section className="mt-6">
            <SectionTitle
              title="Your workflows"
              hint={t(`${data.flows.length} graphs · versioned on save`, `${data.flows.length} alur · versi dibuat saat disimpan`)}
            />
            {data.flows.length === 0 ? (
              <Empty
                icon={<Waypoints className="h-7 w-7" />}
                title="No workflows yet"
                body="Start blank, or fork a ready-made pipeline with typed ports and anti-FP gates already wired."
                action={
                  <button
                    type="button"
                    onClick={createBlank}
                    className="rounded-md border border-cyan-400/30 bg-cyan-400/10 px-3 py-1.5 text-[11px] text-cyan-200 hover:bg-cyan-400/20"
                  >
                    {t("Create blank workflow", "Buat alur kosong")}
                  </button>
                }
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {data.flows.map((flow) => (
                  <div
                    key={flow.id}
                    className="card group relative flex flex-col p-4 transition hover:border-cyan-400/30"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-white/5">
                        <Waypoints className="h-4 w-4 text-cyan-300" />
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Badge className="border-slate-500/30 bg-slate-500/10 text-slate-400">
                          v{flow.version}
                        </Badge>
                        {flow.lastRunStatus && (
                          <StatusPill status={flow.lastRunStatus} />
                        )}
                      </div>
                    </div>
                    <Link
                      href={`/flows/${flow.id}`}
                      className="mt-3 min-w-0 flex-1"
                    >
                      <p className="truncate text-sm font-semibold text-slate-100 group-hover:text-cyan-100">
                        {flow.name}
                      </p>
                      <p className="mt-0.5 line-clamp-2 min-h-8 text-[11px] text-slate-500">
                        {flow.description || t("No description", "Tanpa deskripsi")}
                      </p>
                    </Link>
                    <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-[10px] text-slate-500">
                      <span>
                        {flow.nodeCount} {t("nodes · updated", "simpul · diperbarui")} {timeAgo(flow.updatedAt)}
                      </span>
                      <div className="flex items-center gap-1">
                        <Link
                          href={`/flows/${flow.id}`}
                          className="rounded-md border border-line bg-white/5 p-1.5 text-slate-300 transition hover:bg-white/10"
                          aria-label={t("Open editor", "Buka editor")}
                        >
                          <Play className="h-3 w-3" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => remove(flow)}
                          disabled={busy === flow.id}
                          className="rounded-md border border-line bg-white/5 p-1.5 text-slate-400 transition hover:border-rose-400/30 hover:text-rose-300 disabled:opacity-50"
                          aria-label={t("Delete workflow", "Hapus alur kerja")}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="mt-8">
            <SectionTitle
              title="Templates"
              hint="Forked as an independent workflow with its own version history"
            />
            <div className="grid gap-3 md:grid-cols-3">
              {templates.map((template) => (
                <div key={template.id} className="card flex flex-col p-4">
                  <div className="flex items-start justify-between">
                    <span className="grid h-9 w-9 place-items-center rounded-lg border border-emerald-400/20 bg-emerald-400/10">
                      <FlaskConical className="h-4 w-4 text-emerald-300" />
                    </span>
                    <Badge className="border-emerald-400/20 bg-emerald-400/5 text-emerald-300/80">
                      {template.nodeCount} {t("nodes", "simpul")}
                    </Badge>
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-100">
                    {template.name}
                  </p>
                  <p className="mt-1 flex-1 text-[11px] leading-relaxed text-slate-500">
                    {template.description}
                  </p>
                  <button
                    type="button"
                    onClick={() => fork(template.id)}
                    disabled={busy === template.id}
                    className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-white/5 px-3 py-1.5 text-xs text-slate-200 transition hover:border-cyan-400/30 hover:bg-white/10 disabled:opacity-60"
                  >
                    {busy === template.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Layers className="h-3.5 w-3.5" />
                    )}
                    {t("Use template", "Gunakan templat")}
                  </button>
                </div>
              ))}
            </div>
          </section>

          <div className="mt-8 flex items-center gap-2 text-[11px] text-slate-500">
            <ArrowUpRight className="h-3.5 w-3.5" />
            {t("Need a custom step? See", "Perlu langkah khusus? Lihat")} {" "}
            <Link href="/tools/custom" className="text-cyan-300 hover:text-cyan-200">
              {t("Custom Tools")}
            </Link>
            .
          </div>
        </>
      )}
    </div>
  );
}
