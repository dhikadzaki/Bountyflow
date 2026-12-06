"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  Bug,
  LayoutDashboard,
  Loader2,
  Plus,
  ShieldCheck,
  Waypoints,
  Wrench,
} from "lucide-react";
import { api } from "@/lib/client";
import { LanguageSelect, useText } from "./language";

const NAV = [
  { href: "/", label: "Signal Board", icon: LayoutDashboard },
  { href: "/flows", label: "Workflows", icon: Waypoints },
  { href: "/findings", label: "Findings", icon: Bug },
  { href: "/tools/custom", label: "Custom Tools", icon: Wrench },
];

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname.startsWith(href);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const t = useText();
  const router = useRouter();
  const [creating, setCreating] = useState(false);

  async function createFlow() {
    setCreating(true);
    try {
      const { flow } = await api<{ flow: { id: string } }>("/api/flows", {
        method: "POST",
        body: JSON.stringify({ name: "Untitled workflow" }),
      });
      router.push(`/flows/${flow.id}`);
    } catch {
      setCreating(false);
    }
  }

  return (
    <div className="flex min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-line bg-panel/90 backdrop-blur md:flex">
        <Link href="/" className="flex items-center gap-3 px-5 py-5">
          <span className="grid h-9 w-9 place-items-center rounded-lg border border-cyan-400/30 bg-cyan-400/10">
            <ShieldCheck className="h-5 w-5 text-cyan-300" />
          </span>
          <span>
            <span className="block font-display text-base font-semibold tracking-tight text-foreground">
              BountyFlow
            </span>
            <span className="block text-label font-semibold uppercase tracking-[0.08em] text-slate-400">
              {t("workflow engine", "mesin alur kerja")}
            </span>
          </span>
        </Link>

        <nav className="mt-2 flex flex-1 flex-col gap-1 px-3">
          {NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active
                    ? "bg-accent/10 text-blue-200 ring-1 ring-inset ring-accent/30"
                    : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                }`}
              >
                <item.icon className="h-4 w-4" />
                {t(item.label)}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={createFlow}
            disabled={creating}
            className="mt-4 flex items-center justify-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-data font-medium text-blue-200 transition hover:bg-accent/20 disabled:opacity-60"
          >
            {creating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            {t("New workflow")}
          </button>
        </nav>

        <div className="border-t border-line px-5 py-4 text-[11px] leading-relaxed text-slate-500">
          <div className="mb-3"><LanguageSelect /></div>
          <p className="flex items-center gap-2 text-slate-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
            {t("Local engine", "Mesin lokal")}
          </p>
          <p className="mt-1">{t("Workflow activity is recorded.", "Aktivitas alur kerja tercatat.")}</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col md:pl-60">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-[#05070c]/85 px-4 py-3 backdrop-blur md:hidden">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <ShieldCheck className="h-4 w-4 text-cyan-300" />
            BountyFlow
          </Link>
          <nav className="flex items-center gap-1">
            <LanguageSelect />
            {NAV.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-label={t(item.label)}
                  className={`rounded-md p-2 ${
                    active
                      ? "bg-accent/10 text-blue-200"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <item.icon className="h-4 w-4" />
                </Link>
              );
            })}
          </nav>
        </header>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
