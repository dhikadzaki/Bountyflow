"use client";

import { useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { cn, statusClass } from "@/lib/client";
import { useText } from "./language";

export function Badge({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
        className ?? "border-slate-500/30 bg-slate-500/10 text-slate-300",
      )}
    >
      {children}
    </span>
  );
}

export function StatusPill({ status }: { status: string }) {
  const t = useText();
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize",
        statusClass(status),
      )}
    >
      {(status === "running" || status === "queued") && (
        <span className="h-1.5 w-1.5 rounded-full bg-current animate-bf-pulse" />
      )}
      {t(status).replace(/_/g, " ")}
    </span>
  );
}

export function RiskBadge({ risk }: { risk: string }) {
  const style: Record<string, string> = {
    safe: "border-slate-500/30 bg-slate-500/10 text-slate-400",
    active: "border-cyan-400/30 bg-cyan-400/10 text-cyan-200",
    intrusive: "border-amber-400/30 bg-amber-400/10 text-amber-200",
    exploit: "border-rose-400/30 bg-rose-400/10 text-rose-200",
  };
  return (
    <Badge className={style[risk] ?? style.safe}>{risk}</Badge>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const t = useText();
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-1 text-label font-semibold uppercase tracking-[0.08em] text-blue-300">
            {t(eyebrow)}
          </p>
        )}
        <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-foreground md:text-[28px]">
          {typeof title === "string" ? t(title) : title}
        </h1>
        {description && (
          <p className="mt-1 max-w-2xl text-sm text-slate-400">{typeof description === "string" ? t(description) : description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  const t = useText();
  return (
    <div className="flex items-center gap-2 text-sm text-slate-400">
      <Loader2 className="h-4 w-4 animate-spin" />
      {t(label ?? "Loading…")}
    </div>
  );
}

export function Empty({
  icon,
  title,
  body,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  body?: string;
  action?: React.ReactNode;
}) {
  const t = useText();
  return (
    <div className="card flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      {icon && <div className="text-slate-500">{icon}</div>}
      <div>
        <p className="text-sm font-medium text-slate-200">{t(title)}</p>
        {body && <p className="mt-1 max-w-md text-xs text-slate-500">{t(body)}</p>}
      </div>
      {action}
    </div>
  );
}

export function Kpi({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "default" | "good" | "warn" | "bad" | "info";
}) {
  const t = useText();
  const tones: Record<string, string> = {
    default: "text-slate-100",
    good: "text-emerald-300",
    warn: "text-amber-300",
    bad: "text-rose-300",
    info: "text-cyan-300",
  };
  return (
    <div className="card px-4 py-3.5">
      <p className="text-[11px] uppercase tracking-[0.14em] text-slate-500">
        {t(label)}
      </p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", tones[tone])}>
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-500">{typeof hint === "string" ? t(hint) : hint}</p>}
    </div>
  );
}

export function Meter({ value, className }: { value: number; className?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/5">
      <div
        className={cn("h-full rounded-full bg-cyan-400/80", className)}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function CopyButton({
  text,
  label = "Copy",
  className,
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const t = useText();
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          /* clipboard unavailable */
        }
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-line bg-white/5 px-2 py-1 text-[11px] text-slate-300 transition hover:bg-white/10",
        className,
      )}
    >
      {copied ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
      {t(copied ? "Copied" : label)}
    </button>
  );
}

export function SectionTitle({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  const t = useText();
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <div>
        <h2 className="text-sm font-semibold text-slate-200">{t(title)}</h2>
        {hint && <p className="text-[11px] text-slate-500">{t(hint)}</p>}
      </div>
      {action}
    </div>
  );
}
