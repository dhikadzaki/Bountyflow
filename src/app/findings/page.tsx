"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bug, Loader2, Search, TriangleAlert } from "lucide-react";
import { api, fmtDate } from "@/lib/client";
import { signalMeta } from "@/lib/signals";
import { useText } from "@/components/language";
import type { FindingRecord, SignalStats } from "@/lib/types";
import {
  Badge,
  Empty,
  PageHeader,
  StatusPill,
} from "@/components/ui";

interface FindingsResponse {
  items: Pick<
    FindingRecord,
    | "id"
    | "signalType"
    | "state"
    | "verifierStatus"
    | "title"
    | "method"
    | "target"
    | "score"
    | "deductiveCoverage"
    | "createdAt"
  >[];
  total: number;
  counts: Record<string, number>;
  stats: (SignalStats & { badge: string })[];
}

const STATES = [
  { value: "", label: "All" },
  { value: "verified", label: "Verified" },
  { value: "review", label: "Review" },
  { value: "filtered", label: "Filtered" },
  { value: "false_positive", label: "False positive" },
];

export default function FindingsPage() {
  const t = useText();
  const [data, setData] = useState<FindingsResponse | null>(null);
  const [state, setState] = useState("");
  const [signal, setSignal] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("signal") ?? "";
  });
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (state) params.set("state", state);
      if (signal) params.set("signal", signal);
      if (search) params.set("q", search);
      params.set("limit", "200");
      params.set("summary", "1");
      const result = await api<FindingsResponse>(`/api/findings?${params}`);
      setData(result);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load findings");
    } finally {
      setLoading(false);
    }
  }, [state, signal, search]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  return (
    <div className="mx-auto max-w-7xl px-5 py-7 lg:px-8">
      <PageHeader
        eyebrow="Triage"
        title="Findings"
        description={t("Findings ranked by signal score with explicit evidence coverage. Review missing proof before reporting.", "Temuan diurutkan menurut skor sinyal dengan cakupan bukti yang jelas. Periksa bukti yang belum ada sebelum melapor.")}
      />

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
          <TriangleAlert className="h-4 w-4" /> {error}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg border border-line bg-white/[0.02] p-1">
          {STATES.map((item) => {
            const count =
              item.value === ""
                ? data?.counts
                  ? Object.values(data.counts).reduce((a, b) => a + b, 0)
                  : 0
                : (data?.counts[item.value] ?? 0);
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => setState(item.value)}
                className={`rounded-md px-2.5 py-1 text-[11px] transition ${
                  state === item.value
                    ? "bg-cyan-400/15 text-cyan-200"
                    : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                }`}
              >
                {t(item.label)}
                <span className="ml-1.5 tabular-nums text-slate-500">{count}</span>
              </button>
            );
          })}
        </div>

        <select
          value={signal}
          onChange={(event) => setSignal(event.target.value)}
          className="rounded-lg border border-line bg-[#0b111c] px-2.5 py-1.5 text-xs text-slate-300 outline-none focus:border-cyan-400/40"
        >
          <option value="">{t("All signal classes", "Semua jenis sinyal")}</option>
          {(data?.stats ?? []).map((stat) => (
            <option key={stat.signalType} value={stat.signalType}>
              {signalMeta(stat.signalType).title} ({stat.total})
            </option>
          ))}
        </select>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(query.trim());
          }}
          className="relative ml-auto flex items-center"
        >
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search target, title, verifier…", "Cari target, judul, pemeriksa…")}
            className="w-64 rounded-lg border border-line bg-[#0b111c] py-1.5 pl-8 pr-2 text-xs text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
          />
        </form>
      </div>

      <div className="card mt-4 overflow-hidden">
        {loading && !data ? (
          <div className="flex items-center gap-2 px-4 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> {t("Loading findings…", "Memuat temuan…")}
          </div>
        ) : !data || data.items.length === 0 ? (
          <div className="p-4">
            <Empty
              icon={<Bug className="h-7 w-7" />}
              title="No findings match"
              body="Findings are created by verification nodes after candidate signals pass the differential gates and scoring threshold."
            />
          </div>
        ) : (
          <div className="divide-y divide-white/5">
            {data.items.map((finding) => {
              const meta = signalMeta(finding.signalType);
              const coverage = finding.deductiveCoverage;
              return (
                <Link
                  key={finding.id}
                  href={`/findings/${finding.id}`}
                  className="flex items-start gap-3 px-4 py-3 transition hover:bg-white/[0.03]"
                >
                  <span
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                    style={{ background: meta.color }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={meta.badge}>{meta.title}</Badge>
                      <StatusPill status={finding.state} />
                      <span
                        title={t("Deductive coverage: structured evidence available for applicable checks, not vulnerability probability.", "Cakupan deduktif: bukti terstruktur untuk pemeriksaan yang relevan, bukan probabilitas kerentanan.")}
                      >
                        <Badge className={coverage.score === 100
                          ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                          : "border-amber-400/30 bg-amber-400/10 text-amber-300"}>
                          DCS {coverage.score}% · {coverage.supported}/{coverage.applicable}
                        </Badge>
                      </span>
                      {finding.verifierStatus && (
                        <span className="font-mono text-[10px] text-slate-500">
                          {finding.verifierStatus}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-sm text-slate-200">
                      {finding.title}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-data text-slate-400">
                      {finding.method} {finding.target}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p
                      className={`text-sm font-semibold tabular-nums ${
                        finding.score >= 0.85
                          ? "text-emerald-300"
                          : finding.score >= 0.6
                            ? "text-amber-300"
                            : "text-slate-400"
                      }`}
                    >
                      {(finding.score * 100).toFixed(0)}
                    </p>
                    <p className="text-[10px] text-slate-500">{t("signal score", "skor sinyal")}</p>
                    <p className="mt-0.5 text-[10px] text-slate-600">
                      {fmtDate(finding.createdAt)}
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
      {data && (
        <p className="mt-3 text-[11px] text-slate-500">
          {t(`Showing ${data.items.length} of ${data.total} findings.`, `Menampilkan ${data.items.length} dari ${data.total} temuan.`)}
        </p>
      )}
    </div>
  );
}
