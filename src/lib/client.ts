import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data?.error || `Request failed (${response.status})`);
  }
  return data;
}

export function timeAgo(ts: number | null | undefined): string {
  if (!ts) return "—";
  const delta = Math.max(0, Date.now() - ts);
  const sec = Math.floor(delta / 1000);
  if (sec < 10) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

export function fmtDate(ts: number | null | undefined): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function fmtDuration(
  start: number | null | undefined,
  end: number | null | undefined,
): string {
  if (!start) return "—";
  const delta = Math.max(0, (end ?? Date.now()) - start);
  if (delta < 1000) return `${delta}ms`;
  const sec = delta / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rest = Math.round(sec % 60);
  return `${min}m ${rest}s`;
}

export const STATUS_STYLE: Record<string, string> = {
  queued: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  running: "bg-cyan-400/15 text-cyan-200 border-cyan-400/30",
  awaiting_approval: "bg-amber-400/15 text-amber-200 border-amber-400/30",
  completed: "bg-emerald-400/15 text-emerald-200 border-emerald-400/30",
  completed_with_errors: "bg-orange-400/15 text-orange-200 border-orange-400/30",
  failed: "bg-rose-400/15 text-rose-200 border-rose-400/30",
  cancelled: "bg-slate-500/15 text-slate-400 border-slate-500/30",
  pending: "bg-slate-500/10 text-slate-400 border-slate-500/20",
  skipped: "bg-slate-500/10 text-slate-500 border-slate-500/20",
  verified: "bg-verified/10 text-green-300 border-verified/40",
  review: "bg-review/10 text-yellow-300 border-review/40",
  filtered: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  false_positive: "bg-slate-500/10 text-slate-300 border-slate-500/30",
  blocked: "bg-blocked/10 text-red-300 border-blocked/40",
};

export function statusClass(status: string): string {
  return STATUS_STYLE[status] ?? STATUS_STYLE.pending;
}

export function pretty(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function hostFromUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function terminalStatus(status: string): boolean {
  return [
    "completed",
    "completed_with_errors",
    "failed",
    "cancelled",
    "awaiting_approval",
  ].includes(status);
}
