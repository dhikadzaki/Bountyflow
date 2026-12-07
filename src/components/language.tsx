"use client";

import { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from "react";
import { Languages } from "lucide-react";

type Mode = "auto" | "id" | "en";
type Locale = Exclude<Mode, "auto">;
const key = "bountyflow.language";
const change = "bountyflow:language";
let memory: Mode = "auto";

function snapshot() {
  let mode = memory;
  try {
    const saved = localStorage.getItem(key);
    mode = saved === "id" || saved === "en" ? saved : "auto";
  } catch { /* Storage may be unavailable in private browsers. */ }
  const preferred = (navigator.languages.length ? navigator.languages : [navigator.language])
    .map(lang => lang.toLowerCase().split("-")[0]).find(lang => lang === "id" || lang === "en");
  return `${mode}:${mode === "auto" ? preferred || "en" : mode}`;
}
function subscribe(fn: () => void) {
  const events = [change, "storage", "languagechange"];
  events.forEach(event => window.addEventListener(event, fn));
  return () => events.forEach(event => window.removeEventListener(event, fn));
}
function choose(mode: Mode) {
  memory = mode;
  try { localStorage.setItem(key, mode); } catch { /* Use in-memory preference. */ }
  window.dispatchEvent(new Event(change));
}
const Language = createContext<{ mode: Mode; locale: Locale }>({ mode: "auto", locale: "en" });
export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const value = useSyncExternalStore(subscribe, snapshot, () => "auto:en");
  const [mode, locale] = value.split(":") as [Mode, Locale];
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  return <Language.Provider value={{ mode, locale }}>{children}</Language.Provider>;
}

// Only application-owned UI copy is translated. Never send content off-device.
export function useText() {
  const { locale } = useContext(Language);
  return useCallback((english: string, indonesian?: string) => locale === "en" ? english : indonesian ?? labels[english] ?? english, [locale]);
}
export function useLocale() { return useContext(Language).locale; }
export function LanguageSelect() {
  const { mode, locale } = useContext(Language);
  const label = locale === "id" ? "Bahasa tampilan" : "Display language";
  return <label title={label} className="inline-flex items-center gap-1.5 text-xs text-slate-300">
    <Languages aria-hidden="true" className="h-4 w-4 shrink-0" />
    <select aria-label={label} className="max-w-28 rounded-md border border-line bg-panel px-1.5 py-1.5" value={mode} onChange={e => choose(e.target.value as Mode)}>
      <option value="auto">{locale === "id" ? "Otomatis" : "Auto"}</option>
      <option value="id" lang="id">Indonesia</option><option value="en" lang="en">English</option>
    </select>
  </label>;
}

const labels: Record<string, string> = {
  Targets: "Target", Trigger: "Pemicu", "In-scope": "Dalam cakupan", Input: "Masukan", Output: "Keluaran", Approved: "Disetujui", Item: "Item", Index: "Indeks", Aggregated: "Gabungan", "Body result": "Hasil iterasi",
  "Additional allow patterns": "Pola izin tambahan", "Deny patterns": "Pola larangan", "Strict canonicalization": "Normalisasi ketat", "Deny always wins over allow.": "Larangan selalu mengalahkan izin.", "Lowercase, strip ports on matching.": "Gunakan huruf kecil dan abaikan port saat mencocokkan.",
  "Max iterations": "Batas iterasi", "Iteration concurrency": "Iterasi paralel", "Approval prompt": "Pesan persetujuan", "Report title": "Judul laporan", "Persist snapshot to evidence store": "Simpan salinan dalam penyimpanan bukti", "Max targets": "Batas target", "Max URLs": "Batas URL", "Timeout (s)": "Batas waktu (detik)", "Rate limit": "Batas laju", Threads: "Utas", Concurrency: "Paralelisme", "Status codes": "Kode status", "Max depth": "Kedalaman maksimum", Paths: "Jalur", Threshold: "Ambang", "Max candidates": "Batas kandidat", "Max hosts": "Batas host", "Min entropy": "Entropi minimum", "Probes per host": "Pemeriksaan per host", "Live check": "Pemeriksaan keaktifan", "Fetch config": "Ambil konfigurasi", "Require private IP": "Wajib IP privat", "Value path": "Jalur nilai", Operator: "Operator", Value: "Nilai", "Dedupe key": "Kunci deduplikasi",
  Started: "Dimulai", Duration: "Durasi", Scope: "Cakupan", Parent: "Induk", "Request headers": "Header permintaan", "Response headers": "Header respons", Host: "Host", Path: "Jalur", Node: "Simpul", Run: "Eksekusi", Finding: "Temuan", "Copy cURL": "Salin cURL", Copy: "Salin", "Copied": "Tersalin",
  Timeline: "Linimasa", Nodes: "Simpul", Audit: "Audit",
  Name: "Nama", Category: "Kategori", Description: "Deskripsi", Language: "Bahasa skrip", Command: "Perintah", "Input ports": "Port masukan", "Output ports": "Port keluaran", "Output parser": "Pengurai keluaran", "JSON path": "Jalur JSON", Group: "Grup", "Parameters (JSON array of ParamDef)": "Parameter (larik JSON ParamDef)",
  "Signal Board": "Dasbor", "Signal board": "Dasbor", Workflows: "Alur kerja", Workflow: "Alur kerja", Findings: "Temuan", "Custom Tools": "Alat khusus", "Custom tools": "Alat khusus", "New workflow": "Alur kerja baru",
  "Precision over noise.": "Utamakan temuan yang akurat.", "Visual recon pipelines with deterministic anti-false-positive gates, scope enforcement and a tamper-evident audit trail.": "Pantau alur kerja, tinjau bukti, dan telusuri riwayat pemeriksaan dalam satu dasbor.",
  "Drag, connect, verify.": "Susun, hubungkan, periksa.", "Typed nodes and ports. Scope injection at the input layer. Every save creates an immutable graph version.": "Hubungkan simpul melalui port yang sesuai. Setiap perubahan yang disimpan menghasilkan versi alur baru.",
  Triage: "Triase", "Score-ranked signals after soft-404 filtering, differential checks and evidence verification. False positives feed a shared memory.": "Temuan diurutkan menurut skor setelah penyaringan dan pemeriksaan bukti. Pola positif palsu disimpan untuk tinjauan berikutnya.",
  Verified: "Terverifikasi", Review: "Perlu tinjauan", All: "Semua", Filtered: "Disaring", "False positive": "Positif palsu", "In review": "Dalam tinjauan", "Active runs": "Proses aktif", "Filtered / FP": "Disaring / FP", "human triage queue": "menunggu pemeriksaan", "soft-404 + baseline gates": "filter soft-404 dan acuan", "versioned graphs": "alur dengan riwayat versi", "engine busy": "sedang bekerja", idle: "siaga",
  "Signal classes": "Jenis sinyal", "Verified ratio per finding class across all runs": "Proporsi temuan terverifikasi untuk setiap jenis", "Engine health": "Kondisi mesin", "Binaries discovered on this host": "Alat yang terpasang di perangkat ini", "Recent runs": "Riwayat terbaru", "Execution history across all workflows": "Riwayat eksekusi semua alur kerja", "Verified findings": "Temuan terverifikasi", "Strongest signal scores first; inspect evidence coverage": "Skor sinyal tertinggi dahulu; periksa cakupan buktinya",
  "Your workflows": "Alur kerja Anda", Templates: "Templat", "Forked as an independent workflow with its own version history": "Salinan templat memiliki riwayat versinya sendiri", "No workflows yet": "Belum ada alur kerja", "Start blank, or fork a ready-made pipeline with typed ports and anti-FP gates already wired.": "Mulai dengan alur kosong atau gunakan templat yang sudah tersedia.",
  "No findings match": "Tidak ada temuan yang cocok", "Findings are created by verification nodes after candidate signals pass the differential gates and scoring threshold.": "Temuan ditampilkan setelah sinyal diperiksa dan diberi skor.", "No runs yet": "Belum ada riwayat", "Open a workflow, set a target and execute it. Node timings, tool output and findings are recorded per run.": "Durasi, keluaran alat, dan temuan dicatat untuk setiap eksekusi alur.",
  Extensibility: "Ekstensi", "Wrap any bash or python command as a typed workflow node. Inputs are injected as JSON; stdout is parsed into a chosen port type.": "Kelola alat khusus, format masukan, dan jenis port keluarannya.", "No custom tools": "Belum ada alat khusus", "Create one to make any CLI part of your graph with typed ports.": "Alat khusus yang Anda buat akan tampil di sini.",
  "Loading editor…": "Memuat editor…", "Loading…": "Memuat…", completed: "selesai", completed_with_errors: "selesai dengan kesalahan", failed: "gagal", pending: "menunggu", running: "berjalan", queued: "dalam antrean", cancelled: "dibatalkan", skipped: "dilewati", awaiting_approval: "menunggu persetujuan", verified: "terverifikasi", review: "perlu tinjauan", filtered: "disaring", false_positive: "positif palsu", blocked: "diblokir",
  "Input & Control": "Masukan & kontrol", Reconnaissance: "Pemetaan", "Web Discovery": "Penelusuran web", "Signal Extraction": "Ekstraksi sinyal", "Targeted Detector": "Detektor khusus", Verification: "Verifikasi", "Vuln Scanning": "Pemindaian kerentanan", Exploitation: "Eksploitasi", Custom: "Khusus",
};
