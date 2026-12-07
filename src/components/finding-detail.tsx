"use client";
import { useText } from "./language";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ExternalLink,
  Loader2,
  ShieldOff,
} from "lucide-react";
import { api, fmtDate, pretty } from "@/lib/client";
import { signalMeta } from "@/lib/signals";
import type { FindingRecord, RunSummary } from "@/lib/types";
import { Badge, CopyButton, StatusPill } from "@/components/ui";

interface FindingResponse {
  finding: FindingRecord;
  run: RunSummary | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function buildCurl(finding: FindingRecord): string {
  const request = asRecord(finding.request);
  const headers = asRecord(request.headers);
  const method = String(request.method ?? finding.method ?? "GET");
  const url = String(request.url ?? finding.target);
  const lines = [`curl -i -sS -X ${method} '${url.replace(/'/g, `'\\''`)}'`];
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value !== "string") continue;
    lines.push(`  -H '${key}: ${value.replace(/'/g, `'\\''`)}'`);
  }
  return lines.join(" \\\n");
}

export function FindingDetail({ findingId }: { findingId: string }) {
  const t = useText();
  const [data, setData] = useState<FindingResponse | null>(null);
  const [error, setError] = useState("");
  const [marking, setMarking] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await api<FindingResponse>(
        `/api/findings/${findingId}`,
      );
      setData(response);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load finding");
    }
  }, [findingId]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function markFalsePositive() {
    setMarking(true);
    try {
      await api(`/api/findings/${findingId}/fp`, {
        method: "POST",
        body: JSON.stringify({ note }),
      });
      setNote("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update finding");
    } finally {
      setMarking(false);
    }
  }

  if (!data) {
    return (
      <div className="mx-auto flex max-w-5xl items-center gap-2 px-5 py-10 text-sm text-slate-500">
        {error ? (
          <>
            <AlertTriangle className="h-4 w-4 text-rose-300" /> {error}
          </>
        ) : (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Loading finding…
          </>
        )}
      </div>
    );
  }

  const { finding, run } = data;
  const meta = signalMeta(finding.signalType);
  const request = asRecord(finding.request);
  const response = asRecord(finding.response);
  const evidence = asRecord(finding.evidence);
  const breakdown = finding.scoreBreakdown ?? {};
  const coverage = finding.deductiveCoverage;
  const proofRows = [
    { label: t("Differential control", "Kontrol diferensial"), check: coverage.checks.control },
    { label: t("Independent repeat", "Pengulangan independen"), check: coverage.checks.repeat },
    { label: t("Replayed PoC artifact", "Artefak PoC yang diuji ulang"), check: coverage.checks.poc },
    { label: t("Linked OOB callback", "Callback OOB tertaut"), check: coverage.checks.oob },
  ];
  const curl = buildCurl(finding);

  return (
    <div className="mx-auto max-w-6xl px-5 py-6 lg:px-8">
      <Link
        href={run ? `/runs/${run.id}` : "/findings"}
        className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-300"
      >
        <ArrowLeft className="h-3 w-3" /> {run ? "Back to run" : "Findings"}
      </Link>

      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className={meta.badge}>{meta.title}</Badge>
            <StatusPill status={finding.state} />
            <Badge className={coverage.score === 100
              ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
              : "border-amber-400/30 bg-amber-400/10 text-amber-300"}>
              DCS {coverage.score}% · {coverage.supported}/{coverage.applicable}
            </Badge>
            <Badge className="border-slate-500/30 bg-slate-500/10 font-mono text-slate-400">
              {finding.method}
            </Badge>
            {finding.statusCode !== null && (
              <Badge className="border-slate-500/30 bg-slate-500/10 font-mono text-xs font-bold tabular-nums text-slate-300">
                HTTP {finding.statusCode}
              </Badge>
            )}
          </div>
          <h1 className="mt-2 text-xl font-semibold tracking-tight text-slate-100">
            {finding.title}
          </h1>
          <p className="mt-1 break-all font-mono text-xs text-cyan-200/80">
            {finding.target}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {meta.description} · detected {fmtDate(finding.createdAt)}
            {run && (
              <>
                {" "}
                in{" "}
                <Link
                  href={`/runs/${run.id}`}
                  className="text-cyan-300 hover:text-cyan-200"
                >
                  {run.flowName}
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div className="rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-4 py-2 text-right">
            <p className="text-[10px] uppercase tracking-[0.14em] text-emerald-300/70">
              {t("signal score", "skor sinyal")}
            </p>
            <p className="text-2xl font-semibold text-emerald-200">
              {(finding.score * 100).toFixed(0)}
            </p>
          </div>
          <p className="font-mono text-[10px] text-slate-500">
            {finding.verifierStatus || "no verifier status"}
          </p>
          {finding.baselineDiff !== null && (
            <p className="font-mono text-[10px] text-slate-500">
              baseline diff {(finding.baselineDiff * 100).toFixed(1)}%
            </p>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
          <AlertTriangle className="h-4 w-4" /> {error}
        </div>
      )}

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <section className="card p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
                {t("Replay request", "Permintaan untuk reproduksi")}
              </h2>
              <CopyButton text={curl} label="Copy cURL" />
            </div>
            <pre className="overflow-auto rounded-lg border border-line bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
              {curl}
            </pre>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <KeyValues title="Request headers" value={request.headers} />
              <KeyValues title="Response headers" value={response.headers} />
            </div>
          </section>

          {typeof response.bodyPreview === "string" &&
            response.bodyPreview.length > 0 && (
              <section className="card p-4">
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
                    {t("Response body", "Isi respons")}
                  </h2>
                  <span className="font-mono text-[10px] text-slate-600">
                    {String(response.contentType ?? "")} ·{" "}
                    {String(response.contentLength ?? "")} bytes
                    {response.truncated ? " · truncated" : ""}
                  </span>
                </div>
                <pre className="max-h-96 overflow-auto rounded-lg border border-line bg-black/40 p-3 font-mono text-data leading-relaxed text-slate-300">
                  {response.bodyPreview}
                </pre>
              </section>
            )}

          <section className="card p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
              {t("Evidence object", "Objek bukti")}
            </h2>
            <pre className="max-h-96 overflow-auto rounded-lg border border-line bg-black/40 p-3 font-mono text-data leading-relaxed text-slate-300">
              {pretty(evidence)}
            </pre>
          </section>
        </div>

        <div className="space-y-4">
          <section className="card p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
                {t("Deductive coverage", "Cakupan deduktif")}
              </h2>
              <span className="font-mono text-sm text-cyan-200">{coverage.score}%</span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
              {t("Coverage of structured evidence fields, not a probability or artifact-integrity check. A generated cURL command does not count as a replayed PoC.", "Cakupan kolom bukti terstruktur, bukan probabilitas atau pemeriksaan integritas artefak. Perintah cURL otomatis belum dihitung sebagai PoC yang diuji ulang.")}
            </p>
            <div className="mt-3 space-y-2">
              {proofRows.map(({ label, check }) => (
                <div key={label} className="flex items-start justify-between gap-3 text-[11px]">
                  <span className="text-slate-300">{label}</span>
                  <span className={`shrink-0 font-medium ${check.state === "supported"
                    ? "text-emerald-300"
                    : check.state === "missing"
                      ? "text-amber-300"
                      : "text-slate-500"}`}>
                    {check.state === "supported"
                      ? t("Present", "Ada")
                      : check.state === "missing"
                        ? t("Missing", "Belum ada")
                        : t("Not applicable", "Tidak berlaku")}
                  </span>
                </div>
              ))}
            </div>
          </section>
          <section className="card p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
              {t("Score breakdown", "Rincian skor")}
            </h2>
            <div className="space-y-2">
              {Object.entries(breakdown).map(([key, value]) => {
                const numeric = Number(value) || 0;
                return (
                  <div key={key}>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="capitalize text-slate-400">
                        {key.replace(/([A-Z])/g, " $1")}
                      </span>
                      <span className="font-mono tabular-nums text-slate-300">
                        {numeric.toFixed(2)}
                      </span>
                    </div>
                    <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-white/5">
                      <div
                        className="h-full rounded-full bg-emerald-400/70"
                        style={{
                          width: `${Math.min(100, Math.max(0, numeric * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
              {t("Triage")}
            </h2>
            <p className="text-[11px] leading-relaxed text-slate-500">
              {t("False-positive patterns are remembered for future runs.", "Pola positif palsu disimpan untuk pemeriksaan berikutnya.")}
            </p>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t("Why is this a false positive?", "Mengapa ini positif palsu?")}
              rows={2}
              className="mt-2 w-full rounded-md border border-line bg-[#0b111c] px-2 py-1.5 text-[11px] text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
            />
            <button
              type="button"
              onClick={() => void markFalsePositive()}
              disabled={marking || finding.state === "false_positive"}
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-rose-400/30 bg-rose-400/10 px-2 py-1.5 text-[11px] text-rose-200 transition hover:bg-rose-400/20 disabled:opacity-40"
            >
              {marking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldOff className="h-3.5 w-3.5" />
              )}
              {finding.state === "false_positive"
                ? t("Marked false positive", "Ditandai positif palsu")
                : t("Mark as false positive", "Tandai positif palsu")}
            </button>
            {finding.state === "verified" && (
              <p className="mt-2 flex items-center gap-1 text-[10px] text-emerald-300/80">
                <Check className="h-3 w-3" /> {t("Verified by the scoring policy; inspect proof coverage above.", "Terverifikasi menurut aturan skor; periksa cakupan bukti di atas.")}
              </p>
            )}
          </section>

          <section className="card p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
              {t("Context", "Konteks")}
            </h2>
            <div className="space-y-1.5 text-[11px]">
              <Row label="Host" value={finding.host || "—"} />
              <Row label="Path" value={finding.path || "—"} />
              <Row label="Node" value={finding.nodeId} />
              <Row label="Run" value={finding.runId} />
              <Row label="Finding" value={finding.id} />
            </div>
            {run && (
              <Link
                href={`/runs/${run.id}`}
                className="mt-3 inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:text-cyan-200"
              >
                {t("Open run audit", "Buka audit eksekusi")} <ExternalLink className="h-3 w-3" />
              </Link>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function KeyValues({
  title,
  value,
}: {
  title: string;
  value: unknown;
}) {
  const t = useText();
  const record =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const entries = Object.entries(record).filter(
    ([, entry]) => typeof entry === "string",
  ) as [string, string][];
  return (
    <div>
      <p className="mb-1 text-[10px] uppercase tracking-[0.12em] text-slate-500">
        {t(title)}
      </p>
      {entries.length === 0 ? (
        <p className="text-[11px] text-slate-600">—</p>
      ) : (
        <div className="max-h-40 overflow-auto rounded-md border border-line bg-black/30 p-2 font-mono text-[10px] leading-relaxed">
          {entries.map(([key, entry]) => (
            <p key={key} className="break-all">
              <span className="text-slate-500">{key}:</span>{" "}
              <span className="text-slate-300">{entry}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const t = useText();
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-slate-500">{t(label)}</span>
      <span className="break-all text-right font-mono text-[10px] text-slate-400">
        {value}
      </span>
    </div>
  );
}
