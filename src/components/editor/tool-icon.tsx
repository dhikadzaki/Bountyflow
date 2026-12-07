"use client";

import {
  Archive,
  BadgeCheck,
  Braces,
  Bug,
  Certificate,
  Crosshair,
  Database,
  Diff,
  FileArchive,
  FileKey2,
  FileOutput,
  FileSearch,
  Fingerprint,
  FolderGit2,
  FolderSearch,
  Gauge,
  GitBranch,
  GitFork,
  Globe,
  History,
  KeyRound,
  Layers,
  Link2,
  ListFilter,
  Merge,
  Network,
  Play,
  Radar,
  Repeat,
  Repeat2,
  ScanEye,
  ScanLine,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  UserCheck,
  Waypoints,
  Workflow,
  Wrench,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  Archive,
  BadgeCheck,
  Braces,
  Bug,
  Certificate,
  Crosshair,
  Database,
  Diff,
  FileArchive,
  FileKey2,
  FileOutput,
  FileSearch,
  Fingerprint,
  FolderGit2,
  FolderSearch,
  Gauge,
  GitBranch,
  GitFork,
  Globe,
  History,
  KeyRound,
  Layers,
  Link2,
  ListFilter,
  Merge,
  Network,
  Play,
  Radar,
  Repeat,
  Repeat2,
  ScanEye,
  ScanLine,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  UserCheck,
  Waypoints,
  Workflow,
  Wrench,
};

const ACCENTS: Record<string, string> = {
  start: "#38bdf8",
  "target-input": "#22d3ee",
  "scope-guard": "#2dd4bf",
  condition: "#a78bfa",
  merge: "#94a3b8",
  loop: "#f472b6",
  "loop-end": "#fb7185",
  hitl: "#fbbf24",
  output: "#34d399",
  subfinder: "#fb923c",
  amass: "#f97316",
  "crt-sh": "#facc15",
  dnsx: "#60a5fa",
  httpx: "#22d3ee",
  katana: "#a3e635",
  gau: "#f59e0b",
  waybackurls: "#fbbf24",
  paramspider: "#e879f9",
  linkfinder: "#c084fc",
  "secret-scanner": "#f43f5e",
  "header-analyzer": "#38bdf8",
  "ip-extractor": "#fb7185",
  "git-checker": "#f97316",
  "env-checker": "#eab308",
  "backup-checker": "#f59e0b",
  "path-prober": "#fb923c",
  "soft404-baseline": "#94a3b8",
  "diff-comparator": "#a3e635",
  "git-content-verifier": "#f97316",
  "secret-live-checker": "#f43f5e",
  "ip-verifier": "#fb7185",
  "scoring-engine": "#f472b6",
  nuclei: "#c084fc",
  ffuf: "#a78bfa",
  gobuster: "#8b5cf6",
  nmap: "#60a5fa",
  sqlmap: "#f87171",
};

export function toolAccent(type: string, fallback = "#94a3b8"): string {
  return ACCENTS[type] ?? fallback;
}

export function ToolIcon({
  icon,
  type,
  size = 14,
  className,
  strokeWidth = 1.9,
}: {
  icon: string;
  type?: string;
  size?: number;
  className?: string;
  strokeWidth?: number;
}) {
  const Icon = ICONS[icon] ?? (type ? ICONS[type] : undefined) ?? Wrench;
  return (
    <Icon
      width={size}
      height={size}
      strokeWidth={strokeWidth}
      className={className}
      aria-hidden
    />
  );
}
