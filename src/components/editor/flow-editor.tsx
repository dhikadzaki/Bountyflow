"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useReactFlow,
  type Connection,
  type Edge as RFEdge,
  type IsValidConnection,
  type OnEdgesChange,
  type OnNodesChange,
  type OnReconnect,
} from "@xyflow/react";
import {
  ArrowLeft,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FlaskConical,
  Loader2,
  Play,
  Plus,
  Save,
  Search,
  ShieldAlert,
  SquarePen,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { api, cn, timeAgo } from "@/lib/client";
import { useLocale, useText } from "@/components/language";
import { localizeNode } from "@/lib/node-translations";
import {
  CATEGORY_META,
  DATA_TYPES,
  type CustomToolRecord,
  type FindingRecord,
  type FlowGraph,
  type FlowNode,
  type FlowSummary,
  type NodeDefinition,
  type NodeRunRecord,
  type ParamDef,
  type RunEvent,
  type RunSummary,
} from "@/lib/types";
import { connectionError, validateGraph } from "@/lib/graph";
import { Badge, RiskBadge, Spinner, StatusPill } from "@/components/ui";
import {
  WorkflowNode,
  type BuilderNode,
  type BuilderNodeData,
} from "./canvas-node";
import { ToolIcon, toolAccent } from "./tool-icon";
import { WireEdge } from "./wire-edge";
import {
  EditorCatalogContext,
  type NodeRunBadge,
} from "./catalog-context";

type FlowDetail = FlowSummary & { graph: FlowGraph };
type RFEdgeType = RFEdge;

interface RunDetailResponse {
  run: RunSummary;
  graph: FlowGraph | null;
  nodeRuns: NodeRunRecord[];
  events: RunEvent[];
  findings: FindingRecord[];
  pendingApproval: NodeRunRecord | null;
  audit: { ok: boolean; checked: number; brokenAt: string | null };
}

interface VersionSummary {
  version: number;
  hash: string;
  message: string;
  createdAt: number;
  runCount: number;
}

interface TestResult {
  status: string;
  output?: unknown;
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
}

const NODE_TYPES = { workflow: WorkflowNode };
const EDGE_TYPES = { wire: WireEdge };

const CATEGORY_ORDER = [
  "Input & Control",
  "Reconnaissance",
  "Web Discovery",
  "Signal Extraction",
  "Targeted Detector",
  "Verification",
  "Vuln Scanning",
  "Exploitation",
  "Custom",
] as const;

function customDefinition(tool: CustomToolRecord): NodeDefinition {
  return {
    type: tool.id,
    label: tool.name,
    category: tool.category,
    description: tool.description,
    icon: tool.icon,
    inputs: tool.inputs,
    outputs: tool.outputs,
    params: tool.params,
    risk: "intrusive",
    requiresScope: true,
    custom: true,
  };
}

function defaultParams(definition: NodeDefinition): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const param of definition.params) {
    if (param.default !== undefined) params[param.key] = param.default;
    else if (param.type === "boolean") params[param.key] = false;
    else if (param.type === "number") params[param.key] = 0;
    else params[param.key] = "";
  }
  return params;
}

function toBuilderNode(node: FlowNode): BuilderNode {
  return {
    id: node.id,
    type: "workflow",
    position: node.position,
    data: {
      nodeType: node.data.nodeType,
      label: node.data.label,
      params: { ...node.data.params },
      note: node.data.note,
    },
  };
}

function toBuilderEdge(edge: FlowGraph["edges"][number]): RFEdgeType {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle ?? undefined,
    targetHandle: edge.targetHandle ?? undefined,
    type: "wire",
    animated: edge.animated ?? false,
  };
}

function serialize(nodes: BuilderNode[], edges: RFEdgeType[]): FlowGraph {
  return {
    nodes: nodes.map((node) => ({
      id: node.id,
      type: "workflow",
      position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
      data: {
        nodeType: node.data.nodeType,
        label: node.data.label || undefined,
        params: node.data.params ?? {},
        note: node.data.note,
      },
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: edge.targetHandle ?? null,
    })),
  };
}

export function FlowEditor({ flowId }: { flowId: string }) {
  return (
    <ReactFlowProvider>
      <EditorInner flowId={flowId} />
    </ReactFlowProvider>
  );
}

function EditorInner({ flowId }: { flowId: string }) {
  const t = useText();
  const locale = useLocale();
  const { fitView, screenToFlowPosition } = useReactFlow();
  const [flow, setFlow] = useState<FlowDetail | null>(null);
  const [catalog, setCatalog] = useState<NodeDefinition[]>([]);
  const [customTools, setCustomTools] = useState<CustomToolRecord[]>([]);
  const [versions, setVersions] = useState<VersionSummary[]>([]);
  const [nodes, setNodes] = useState<BuilderNode[]>([]);
  const [edges, setEdges] = useState<RFEdgeType[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [flowName, setFlowName] = useState("");
  const [target, setTarget] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [run, setRun] = useState<RunSummary | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [nodeRuns, setNodeRuns] = useState<NodeRunRecord[]>([]);
  const [pendingApproval, setPendingApproval] =
    useState<NodeRunRecord | null>(null);
  const [runFindings, setRunFindings] = useState<FindingRecord[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [showVersions, setShowVersions] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const feedRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const lastSeq = useRef(0);

  const definitions = useMemo(() => {
    const map = new Map<string, NodeDefinition>();
    for (const definition of catalog) map.set(definition.type, localizeNode(definition, locale, t));
    for (const tool of customTools) {
      map.set(tool.id, customDefinition(tool));
    }
    return map;
  }, [catalog, customTools, locale, t]);

  const runBadges = useMemo(() => {
    const latest = new Map<string, NodeRunRecord>();
    for (const record of nodeRuns) {
      const current = latest.get(record.nodeId);
      if (!current || record.startedAt >= current.startedAt) {
        latest.set(record.nodeId, record);
      }
    }
    const map = new Map<string, NodeRunBadge>();
    for (const [nodeId, record] of latest) {
      map.set(nodeId, {
        status: record.status,
        iteration: record.iteration,
        durationMs:
          record.finishedAt && record.startedAt
            ? record.finishedAt - record.startedAt
            : null,
        nodeRunId: record.id,
      });
    }
    return map;
  }, [nodeRuns]);

  const graph = useMemo(() => serialize(nodes, edges), [nodes, edges]);

  const validation = useMemo(
    () => validateGraph(graph, (type) => definitions.get(type)),
    [graph, definitions],
  );

  const selectedNode = nodes.find((node) => node.id === selectedId) ?? null;
  const selectedDefinition = selectedNode
    ? definitions.get(selectedNode.data.nodeType)
    : undefined;

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const [flowResponse, catalogResponse, toolsResponse, versionsResponse] =
          await Promise.all([
            api<{ flow: FlowDetail }>(`/api/flows/${flowId}`),
            api<{ nodes: NodeDefinition[] }>("/api/catalog"),
            api<{ tools: CustomToolRecord[] }>("/api/custom-tools"),
            api<{ versions: VersionSummary[] }>(
              `/api/flows/${flowId}/versions`,
            ),
          ]);
        if (!alive) return;
        const loadedFlow = flowResponse.flow;
        setFlow(loadedFlow);
        setFlowName(loadedFlow.name);
        setCatalog(catalogResponse.nodes);
        setCustomTools(toolsResponse.tools);
        setVersions(versionsResponse.versions);
        setNodes(loadedFlow.graph.nodes.map(toBuilderNode));
        setEdges(loadedFlow.graph.edges.map(toBuilderEdge));
        const targetNode = loadedFlow.graph.nodes.find(
          (node) => node.data.nodeType === "target-input",
        );
        const defaultTarget = String(targetNode?.data.params.targets ?? "")
          .split(/[\n,]/)[0]
          ?.trim();
        if (defaultTarget) setTarget(defaultTarget);
      } catch (err) {
        if (alive) {
          setError(err instanceof Error ? err.message : "Failed to load flow");
        }
      } finally {
        if (alive) setLoading(false);
      }
    }
    void load();
    return () => {
      alive = false;
    };
  }, [flowId]);

  const hasNodes = nodes.length > 0;
  const flowKey = flow?.id;
  useEffect(() => {
    if (!flowKey || !hasNodes) return;
    const element = canvasRef.current;
    if (!element) return;
    let frame = 0;
    let width = 0;
    let height = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        void fitView({ padding: 0.2, duration: 260 });
      });
    };
    const observer = new ResizeObserver(([entry]) => {
      const box = entry.contentRect;
      if (Math.abs(box.width - width) < 4 && Math.abs(box.height - height) < 4) {
        return;
      }
      width = box.width;
      height = box.height;
      fit();
    });
    observer.observe(element);
    const timer = setTimeout(fit, 120);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [fitView, flowKey, hasNodes]);

  useEffect(() => {
    if (!runId) return;
    let cancelled = false;
    async function tick() {
      try {
        const detail = await api<RunDetailResponse>(
          `/api/runs/${runId}?after=${lastSeq.current}`,
        );
        if (cancelled) return;
        setRun(detail.run);
        setNodeRuns(detail.nodeRuns);
        setPendingApproval(detail.pendingApproval);
        setRunFindings(detail.findings);
        if (detail.events.length > 0) {
          const incoming = detail.events;
          lastSeq.current = Math.max(
            lastSeq.current,
            ...incoming.map((event) => event.seq),
          );
          setEvents((prev) => {
            const map = new Map(prev.map((event) => [event.seq, event]));
            incoming.forEach((event) => map.set(event.seq, event));
            return [...map.values()]
              .sort((a, b) => a.seq - b.seq)
              .slice(-500);
          });
        }
      } catch {
        /* transient poll failure */
      }
    }
    void tick();
    const timer = setInterval(() => void tick(), 1400);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [runId, run?.status]);

  useEffect(() => {
    const feed = feedRef.current;
    if (feed) feed.scrollTop = feed.scrollHeight;
  }, [events.length, testResult]);

  const onNodesChange: OnNodesChange<BuilderNode> = useCallback(
    (changes) => setNodes((current) => changes.applyTo(current)),
    [],
  );
  const onEdgesChange: OnEdgesChange<RFEdgeType> = useCallback(
    (changes) => setEdges((current) => changes.applyTo(current)),
    [],
  );

  const connectionProblem = useCallback(
    (connection: Connection, currentEdges: RFEdgeType[] = edges) => {
      const pseudo = {
        id: "preview",
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle,
        targetHandle: connection.targetHandle,
      };
      return connectionError(
        serialize(nodes, currentEdges),
        pseudo,
        (type) => definitions.get(type),
      );
    },
    [nodes, edges, definitions],
  );

  const isValidConnection: IsValidConnection<RFEdgeType> = useCallback(
    (candidate) => !connectionProblem(candidate as Connection),
    [connectionProblem],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      const problem = connectionProblem(connection);
      if (problem) {
        setError(problem);
        setNotice("");
        return;
      }
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            id: `e-${crypto.randomUUID().slice(0, 8)}`,
            type: "wire",
          },
          current,
        ),
      );
      setDirty(true);
      setError("");
    },
    [connectionProblem],
  );

  const onReconnect: OnReconnect<RFEdgeType> = useCallback(
    (oldEdge, connection) => {
      const remaining = edges.filter((edge) => edge.id !== oldEdge.id);
      const problem = connectionProblem(connection, remaining);
      if (problem) {
        setError(problem);
        setNotice("");
        return;
      }
      setEdges((current) =>
        current.map((edge) =>
          edge.id === oldEdge.id
            ? {
                ...edge,
                source: connection.source,
                target: connection.target,
                sourceHandle: connection.sourceHandle ?? null,
                targetHandle: connection.targetHandle ?? null,
              }
            : edge,
        ),
      );
      setDirty(true);
      setError("");
    },
    [connectionProblem, edges],
  );

  const addNode = useCallback(
    (type: string, position?: { x: number; y: number }) => {
      const definition = definitions.get(type);
      if (!definition) return;
      const id = `${type}-${crypto.randomUUID().slice(0, 6)}`;
      const point =
        position ??
        screenToFlowPosition({
          x: window.innerWidth / 2 + (Math.random() * 120 - 60),
          y: window.innerHeight / 2 + (Math.random() * 120 - 60),
        });
      setNodes((current) => [
        ...current,
        {
          id,
          type: "workflow",
          position: point,
          data: {
            nodeType: type,
            params: defaultParams(definition),
          },
        },
      ]);
      setSelectedId(id);
      setDirty(true);
      setError("");
    },
    [definitions, screenToFlowPosition],
  );

  function updateSelected(mutate: (data: BuilderNodeData) => BuilderNodeData) {
    if (!selectedId) return;
    setNodes((current) =>
      current.map((node) =>
        node.id === selectedId ? { ...node, data: mutate(node.data) } : node,
      ),
    );
    setDirty(true);
  }

  function updateParam(key: string, value: unknown) {
    updateSelected((data) => ({
      ...data,
      params: { ...data.params, [key]: value },
    }));
  }

  function deleteSelected() {
    if (!selectedId) return;
    setNodes((current) => current.filter((node) => node.id !== selectedId));
    setEdges((current) =>
      current.filter(
        (edge) => edge.source !== selectedId && edge.target !== selectedId,
      ),
    );
    setSelectedId(null);
    setDirty(true);
  }

  async function save(options: { silent?: boolean } = {}): Promise<boolean> {
    if (!flow) return false;
    if (saving) return false;
    const currentGraph = serialize(nodes, edges);
    const result = validateGraph(currentGraph, (type) =>
      definitions.get(type),
    );
    if (!result.ok) {
      setError(result.errors[0]);
      setNotice("");
      return false;
    }
    setSaving(true);
    try {
      const response = await api<{ flow: FlowDetail }>(
        `/api/flows/${flowId}`,
        {
          method: "PUT",
          body: JSON.stringify({
            graph: currentGraph,
            name: flowName.trim() || flow.name,
            description: flow.description,
            message: "Saved from editor",
          }),
        },
      );
      setFlow(response.flow);
      setDirty(false);
      setError("");
      if (!options.silent) {
        setNotice(`Saved version v${response.flow.version}`);
        setTimeout(() => setNotice(""), 2500);
      }
      const versionsResponse = await api<{ versions: VersionSummary[] }>(
        `/api/flows/${flowId}/versions`,
      );
      setVersions(versionsResponse.versions);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function startRun() {
    if (!target.trim()) {
      setError("Set a run target first.");
      return;
    }
    if (dirty) {
      const saved = await save({ silent: true });
      if (!saved) return;
    }
    setStarting(true);
    try {
      const response = await api<{ run: RunSummary; warnings: string[] }>(
        `/api/flows/${flowId}/run`,
        {
          method: "POST",
          body: JSON.stringify({ target: target.trim() }),
        },
      );
      lastSeq.current = 0;
      setEvents([]);
      setNodeRuns([]);
      setRunFindings([]);
      setPendingApproval(null);
      setTestResult(null);
      setRun(response.run);
      setRunId(response.run.id);
      setConsoleOpen(true);
      setError("");
      setNotice("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start run");
    } finally {
      setStarting(false);
    }
  }

  async function cancelRun() {
    if (!runId) return;
    try {
      await api(`/api/runs/${runId}/cancel`, { method: "POST" });
      const detail = await api<RunDetailResponse>(`/api/runs/${runId}`);
      setRun(detail.run);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel");
    }
  }

  async function decide(decision: "approved" | "rejected") {
    if (!runId || !pendingApproval) return;
    setDeciding(true);
    try {
      await api(`/api/runs/${runId}/approve`, {
        method: "POST",
        body: JSON.stringify({ nodeId: pendingApproval.nodeId, decision }),
      });
      if (decision === "approved") {
        await api(`/api/runs/${runId}/resume`, { method: "POST" }).catch(
          () => undefined,
        );
        setRun((current) =>
          current ? { ...current, status: "queued" } : current,
        );
      } else {
        setRun((current) =>
          current ? { ...current, status: "cancelled" } : current,
        );
      }
      setPendingApproval(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
    } finally {
      setDeciding(false);
    }
  }

  async function testNode() {
    if (!selectedNode || !selectedDefinition) return;
    setTesting(true);
    setTestResult(null);
    setConsoleOpen(true);
    try {
      const response = await api<{ test: TestResult }>(
        `/api/flows/${flowId}/test-node`,
        {
          method: "POST",
          body: JSON.stringify({
            nodeId: selectedNode.id,
            graph: serialize(nodes, edges),
            target: target.trim(),
          }),
        },
      );
      setTestResult(response.test);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Node test failed");
    } finally {
      setTesting(false);
    }
  }

  async function download(format: "sh" | "py") {
    setExportOpen(false);
    try {
      const response = await api<{ filename: string; script: string }>(
        `/api/export?flowId=${flowId}&format=${format}`,
      );
      const blob = new Blob([response.script], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = response.filename;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    }
  }

  async function renameFlow() {
    if (!flow || flowName.trim() === flow.name) return;
    try {
      const response = await api<{ flow: FlowDetail }>(
        `/api/flows/${flowId}`,
        {
          method: "PUT",
          body: JSON.stringify({ name: flowName.trim() || flow.name }),
        },
      );
      setFlow(response.flow);
      setFlowName(response.flow.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rename failed");
    }
  }

  const grouped = useMemo(() => {
    const query = paletteQuery.trim().toLowerCase();
    const filtered = catalog
      .concat(customTools.map(customDefinition))
      .filter((definition) => {
        if (!query) return true;
        return (
          definition.label.toLowerCase().includes(query) ||
          definition.type.toLowerCase().includes(query) ||
          definition.description.toLowerCase().includes(query) ||
          definition.category.toLowerCase().includes(query) ||
          t(definition.category).toLowerCase().includes(query) ||
          (definitions.get(definition.type)?.label.toLowerCase().includes(query) ?? false) ||
          (definitions.get(definition.type)?.description.toLowerCase().includes(query) ?? false)
        );
      });
    const groups = new Map<string, NodeDefinition[]>();
    for (const category of CATEGORY_ORDER) groups.set(category, []);
    for (const definition of filtered) {
      if (!groups.has(definition.category)) groups.set(definition.category, []);
      groups.get(definition.category)!.push(definitions.get(definition.type) ?? definition);
    }
    return [...groups.entries()].filter(([, items]) => items.length > 0);
  }, [catalog, customTools, paletteQuery, definitions, t]);

  const runIsActive =
    run !== null &&
    ["queued", "running", "awaiting_approval"].includes(run.status);

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center">
        <Spinner label="Loading editor…" />
      </div>
    );
  }

  if (!flow) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3">
        <TriangleAlert className="h-6 w-6 text-rose-300" />
        <p className="text-sm text-slate-300">{error || "Flow not found"}</p>
        <Link href="/flows" className="text-xs text-cyan-300">
          {t("Back to workflows", "Kembali ke alur kerja")}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-53px)] flex-col overflow-hidden md:h-dvh">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-[#070b12]/90 px-3 py-2 backdrop-blur">
        <Link
          href="/flows"
          className="rounded-md border border-line bg-white/5 p-1.5 text-slate-400 transition hover:text-slate-100"
          aria-label={t("Back", "Kembali")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <input
          value={flowName}
          onChange={(event) => setFlowName(event.target.value)}
          onBlur={() => void renameFlow()}
          className="min-w-0 max-w-[260px] truncate rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm font-semibold text-slate-100 outline-none hover:border-line focus:border-cyan-400/40"
        />
        <Badge className="border-slate-500/30 bg-slate-500/10 text-slate-400">
          v{flow.version}
          {dirty && <span className="text-amber-300">•</span>}
        </Badge>
        {validation.ok ? (
          <span className="hidden items-center gap-1 text-[10px] text-emerald-300/80 sm:flex">
            <Check className="h-3 w-3" /> {t("valid graph", "alur valid")}
          </span>
        ) : (
          <span className="hidden items-center gap-1 text-[10px] text-amber-300/80 sm:flex">
            <TriangleAlert className="h-3 w-3" /> {validation.errors.length} {t(validation.errors.length === 1 ? "issue" : "issues", "masalah")}
          </span>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <input
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              placeholder="example.com"
              title={t(
                "Target must match the Scope Guard allowlist.",
                "Target harus cocok dengan daftar izin Scope Guard.",
              )}
              className="w-40 rounded-lg border border-line bg-[#0b111c] px-2.5 py-1.5 text-xs text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40 lg:w-52"
            />
          </div>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !dirty}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {t("Save", "Simpan")}
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportOpen((open) => !open)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 transition hover:bg-white/10"
            >
              <Download className="h-3.5 w-3.5" />
              {t("Export", "Ekspor")}
              <ChevronDown className="h-3 w-3" />
            </button>
            {exportOpen && (
              <div className="absolute right-0 z-30 mt-1 w-40 overflow-hidden rounded-lg border border-line bg-[#0b111c] shadow-xl">
                <button
                  type="button"
                  onClick={() => void download("sh")}
                  className="block w-full px-3 py-2 text-left text-xs text-slate-300 hover:bg-white/5"
                >
                  Bash (.sh)
                </button>
                <button
                  type="button"
                  onClick={() => void download("py")}
                  className="block w-full px-3 py-2 text-left text-xs text-slate-300 hover:bg-white/5"
                >
                  Python (.py)
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => void startRun()}
            disabled={starting}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-400/15 px-3 py-1.5 text-xs font-medium text-cyan-100 transition hover:bg-cyan-400/25 disabled:opacity-60"
          >
            {starting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {t("Run", "Jalankan")}
          </button>
        </div>
      </div>

      {(error || notice) && (
        <div
          className={cn(
            "flex items-center gap-2 border-b px-3 py-1.5 text-[11px]",
            error
              ? "border-rose-400/20 bg-rose-400/10 text-rose-200"
              : "border-emerald-400/20 bg-emerald-400/10 text-emerald-200",
          )}
        >
          {error ? (
            <TriangleAlert className="h-3.5 w-3.5" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
          <span className="min-w-0 flex-1 truncate">{error || notice}</span>
          <button
            type="button"
            onClick={() => {
              setError("");
              setNotice("");
            }}
            className="text-slate-400 hover:text-slate-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-panel lg:flex">
          <div className="border-b border-line p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                value={paletteQuery}
                onChange={(event) => setPaletteQuery(event.target.value)}
                placeholder={t("Search nodes…", "Cari simpul…")}
                className="w-full rounded-md border border-line bg-[#0b111c] py-1.5 pl-7 pr-2 text-[11px] text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
              />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            {grouped.map(([category, items]) => {
              const open = !collapsed[category];
              const meta = CATEGORY_META[category as keyof typeof CATEGORY_META];
              return (
                <div key={category} className="mb-1">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsed((current) => ({
                        ...current,
                        [category]: !current[category],
                      }))
                    }
                    className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-label font-semibold uppercase tracking-[0.08em] text-slate-400 hover:text-slate-300"
                  >
                    {open ? (
                      <ChevronDown className="h-3 w-3" />
                    ) : (
                      <ChevronRight className="h-3 w-3" />
                    )}
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: meta?.color ?? "#94a3b8" }}
                    />
                    {t(category)}
                    <span className="ml-auto tabular-nums text-slate-600">
                      {items.length}
                    </span>
                  </button>
                  {open && (
                    <div className="space-y-0.5">
                      {items.map((definition) => (
                        <div
                          key={definition.type}
                          draggable
                          onDragStart={(event) => {
                            event.dataTransfer.setData(
                              "application/bountyflow-node",
                              definition.type,
                            );
                            event.dataTransfer.effectAllowed = "move";
                          }}
                          onClick={() => addNode(definition.type)}
                          title={definition.description}
                          className="group flex cursor-grab items-center gap-2 rounded-md border border-transparent px-1.5 py-1.5 transition hover:border-line hover:bg-white/[0.04] active:cursor-grabbing"
                        >
                          <span
                            className="grid h-6 w-6 shrink-0 place-items-center rounded-md border"
                            style={{
                              borderColor: `${toolAccent(definition.type, meta?.color)}55`,
                              color: toolAccent(definition.type, meta?.color),
                              background: `${toolAccent(definition.type, meta?.color)}14`,
                              boxShadow: `0 0 12px ${toolAccent(definition.type, meta?.color)}18`,
                            }}
                          >
                            <ToolIcon
                              icon={definition.icon}
                              type={definition.type}
                              size={12}
                            />
                          </span>
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-300 group-hover:text-slate-100">
                            {definition.label}
                          </span>
                          {definition.risk !== "safe" && (
                            <span
                              className={cn(
                                "h-1.5 w-1.5 shrink-0 rounded-full",
                                definition.risk === "exploit"
                                  ? "bg-rose-400"
                                  : definition.risk === "intrusive"
                                    ? "bg-amber-400"
                                    : "bg-cyan-400/70",
                              )}
                            />
                          )}
                          <Plus className="h-3 w-3 shrink-0 text-slate-600 group-hover:text-cyan-300" />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        <div className="relative flex min-w-0 flex-1 flex-col">
          <div
            ref={canvasRef}
            className="relative min-h-0 flex-1 bg-background"
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onDrop={(event) => {
              event.preventDefault();
              const type = event.dataTransfer.getData(
                "application/bountyflow-node",
              );
              if (!type) return;
              addNode(
                type,
                screenToFlowPosition({
                  x: event.clientX,
                  y: event.clientY,
                }),
              );
            }}
          >
            <EditorCatalogContext.Provider
              value={{ definitions, runs: runBadges }}
            >
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={NODE_TYPES}
                edgeTypes={EDGE_TYPES}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                isValidConnection={isValidConnection}
                onReconnect={onReconnect}
                onNodeDragStop={() => setDirty(true)}
                onNodesDelete={() => setDirty(true)}
                onEdgesDelete={() => setDirty(true)}
                onSelectionChange={({ nodes: selected }) =>
                  setSelectedId(selected[0]?.id ?? null)
                }
                onPaneClick={() => setSelectedId(null)}
                snapToGrid
                snapGrid={[16, 16]}
                minZoom={0.15}
                maxZoom={1.6}
                deleteKeyCode={["Backspace", "Delete"]}
                defaultEdgeOptions={{ type: "wire" }}
                connectionLineType={ConnectionLineType.Bezier}
                connectionLineStyle={{
                  stroke: "#7dd3fc",
                  strokeWidth: 1.6,
                  strokeDasharray: "5 5",
                  opacity: 0.9,
                }}
                edgesReconnectable
                reconnectRadius={24}
                proOptions={{ hideAttribution: true }}
                className="[&_.react-flow__pane]:cursor-crosshair"
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={22}
                  size={1}
                  color="rgba(148,163,184,0.16)"
                />
                <Controls showInteractive={false} />
                <MiniMap
                  pannable
                  zoomable
                  nodeColor={(node) => {
                    const data = node.data as BuilderNodeData;
                    const definition = definitions.get(data.nodeType);
                    if (!definition) return "#334155";
                    return (
                      CATEGORY_META[definition.category]?.color ?? "#94a3b8"
                    );
                  }}
                  maskColor="rgba(5,7,12,0.75)"
                  style={{ width: 140, height: 90 }}
                />
                <Panel
                  position="bottom-left"
                  className="!m-2 rounded-md border border-line bg-[#080d16]/85 px-2 py-1 text-[10px] text-slate-500"
                >
                  {nodes.length} {t("nodes", "simpul")} · {edges.length} {t("edges · drag a right-hand dot to a left-hand dot", "koneksi · seret titik kanan ke titik kiri")}
                </Panel>
              </ReactFlow>
            </EditorCatalogContext.Provider>
          </div>

          <div
            className={cn(
              "shrink-0 border-t border-line bg-[#070b12]",
              consoleOpen ? "h-[230px]" : "h-9",
            )}
          >
            <div className="flex h-9 items-center gap-2 px-3">
              <button
                type="button"
                onClick={() => setConsoleOpen((open) => !open)}
                className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300 hover:text-slate-100"
              >
                {consoleOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                {t("Console", "Konsol")}
              </button>
              {run && (
                <>
                  <StatusPill status={run.status} />
                  <Link
                    href={`/runs/${run.id}`}
                    className="text-[10px] text-cyan-300 hover:text-cyan-200"
                  >
                    {t("open run ↗", "lihat eksekusi ↗")}
                  </Link>
                  {runIsActive && run.status !== "awaiting_approval" && (
                    <button
                      type="button"
                      onClick={() => void cancelRun()}
                      className="inline-flex items-center gap-1 text-[10px] text-rose-300 hover:text-rose-200"
                    >
                      <Ban className="h-3 w-3" /> {t("cancel", "batalkan")}
                    </button>
                  )}
                </>
              )}
              {runFindings.length > 0 && (
                <span className="text-[10px] text-emerald-300">
                  {runFindings.filter((f) => f.state === "verified").length}{" "}
                  {t("verified findings", "temuan terverifikasi")}
                </span>
              )}
              <span className="ml-auto text-[10px] text-slate-600">
                {events.length} {t("events", "peristiwa")}
              </span>
            </div>
            {consoleOpen && (
              <div className="flex h-[calc(230px-36px)] min-h-0 flex-col border-t border-line">
                {pendingApproval && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-amber-400/20 bg-amber-400/10 px-3 py-2">
                    <ShieldAlert className="h-4 w-4 text-amber-300" />
                    <p className="min-w-0 flex-1 text-[11px] text-amber-100">
                      {t("Approval required for", "Persetujuan diperlukan untuk")} {" "}
                      <span className="font-mono">{pendingApproval.nodeId}</span>{" "}
                      ({pendingApproval.nodeType}). {t("Review scope and active techniques before continuing.", "Periksa cakupan dan teknik yang diizinkan sebelum melanjutkan.")}
                    </p>
                    <button
                      type="button"
                      disabled={deciding}
                      onClick={() => void decide("approved")}
                      className="rounded-md border border-emerald-400/30 bg-emerald-400/15 px-2 py-1 text-[10px] text-emerald-100 hover:bg-emerald-400/25 disabled:opacity-50"
                    >
                      {t("Approve & continue", "Setujui dan lanjutkan")}
                    </button>
                    <button
                      type="button"
                      disabled={deciding}
                      onClick={() => void decide("rejected")}
                      className="rounded-md border border-rose-400/30 bg-rose-400/10 px-2 py-1 text-[10px] text-rose-200 hover:bg-rose-400/20 disabled:opacity-50"
                    >
                      {t("Reject", "Tolak")}
                    </button>
                  </div>
                )}
                {testResult && (
                  <div className="max-h-24 overflow-auto border-b border-line bg-white/[0.02] px-3 py-2">
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] font-medium uppercase tracking-wide text-cyan-300">
                        Node test · {testResult.status}
                      </p>
                      <button
                        type="button"
                        onClick={() => setTestResult(null)}
                        className="text-slate-500 hover:text-slate-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[10px] leading-relaxed text-slate-400">
                      {testResult.stdout ||
                        testResult.stderr ||
                        JSON.stringify(testResult.output, null, 2)}
                    </pre>
                  </div>
                )}
                <div
                  ref={feedRef}
                  className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-xs leading-[1.6]"
                >
                  {events.length === 0 ? (
                    <p className="text-slate-600">
                      {t("Node events will appear here.", "Aktivitas simpul akan ditampilkan di sini.")}
                    </p>
                  ) : (
                    events.map((event) => (
                      <div key={event.seq} className="flex gap-2">
                        <span className="shrink-0 text-slate-600">
                          {new Date(event.ts).toLocaleTimeString()}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 uppercase",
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
                        <span className="min-w-0 break-words text-slate-400">
                          {event.message}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="hidden w-80 shrink-0 flex-col overflow-y-auto border-l border-line bg-panel xl:flex">
          {!selectedNode ? (
            <div className="p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">
                  {t("Workflow")}
                </h2>
                <button
                  type="button"
                  onClick={() => setShowVersions((open) => !open)}
                  className="inline-flex items-center gap-1 text-[10px] text-cyan-300 hover:text-cyan-200"
                >
                  <SquarePen className="h-3 w-3" />
                  {versions.length} {t("versions", "versi")}
                </button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-line bg-white/[0.02] px-2.5 py-2">
                  <p className="text-[10px] text-slate-500">{t("Nodes", "Simpul")}</p>
                  <p className="text-lg font-semibold text-slate-100">
                    {nodes.length}
                  </p>
                </div>
                <div className="rounded-lg border border-line bg-white/[0.02] px-2.5 py-2">
                  <p className="text-[10px] text-slate-500">{t("Edges", "Koneksi")}</p>
                  <p className="text-lg font-semibold text-slate-100">
                    {edges.length}
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-2">
                <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500">
                  {t("Validation", "Validasi")}
                </p>
                {validation.ok && validation.warnings.length === 0 && (
                  <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                    <Check className="h-3.5 w-3.5" /> {t("Graph is executable", "Alur siap dijalankan")}
                  </p>
                )}
                {validation.errors.map((message) => (
                  <p
                    key={message}
                    className="flex items-start gap-1.5 text-[11px] text-rose-300"
                  >
                    <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                    {message}
                  </p>
                ))}
                {validation.warnings.map((message) => (
                  <p
                    key={message}
                    className="flex items-start gap-1.5 text-[11px] text-amber-300/90"
                  >
                    <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                    {message}
                  </p>
                ))}
              </div>

              {showVersions && (
                <div className="mt-4 border-t border-line pt-3">
                  <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500">
                    {t("Version history", "Riwayat versi")}
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {versions.map((version) => (
                      <div
                        key={version.version}
                        className="rounded-md border border-line bg-white/[0.02] px-2 py-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[10px] text-slate-300">
                            v{version.version}
                          </span>
                          <span className="text-[9px] text-slate-500">
                            {timeAgo(version.createdAt)}
                          </span>
                        </div>
                        <p className="truncate text-[10px] text-slate-500">
                          {version.message || "—"} · {version.runCount} runs
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-5 rounded-lg border border-line bg-white/[0.02] p-3 text-[11px] leading-relaxed text-slate-500">
                <p className="mb-1 text-slate-400">{t("Canvas tips", "Petunjuk kanvas")}</p>
                <p>{t("Select a node to see its parameters.", "Pilih simpul untuk melihat parameternya.")}</p>
                <p>{t("Connect ports with compatible types.", "Hubungkan port dengan tipe yang sesuai.")}</p>
              </div>

              {runFindings.length > 0 && (
                <div className="mt-5">
                  <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500">
                    This run · findings
                  </p>
                  <div className="mt-2 space-y-1">
                    {runFindings.slice(0, 6).map((finding) => (
                      <Link
                        key={finding.id}
                        href={`/findings/${finding.id}`}
                        className="block truncate rounded-md border border-line bg-white/[0.02] px-2 py-1 text-[10px] text-slate-300 hover:border-cyan-400/30"
                      >
                        {finding.title}
                        <span className="ml-1 text-emerald-300">
                          {(finding.score * 100).toFixed(0)}
                        </span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <NodeConfig
              node={selectedNode}
              definition={selectedDefinition}
              onChangeParam={updateParam}
              onChangeMeta={(patch) =>
                updateSelected((data) => ({ ...data, ...patch }))
              }
              onDelete={deleteSelected}
              onTest={() => void testNode()}
              testing={testing}
            />
          )}
        </aside>
      </div>
    </div>
  );
}

function NodeConfig({
  node,
  definition,
  onChangeParam,
  onChangeMeta,
  onDelete,
  onTest,
  testing,
}: {
  node: BuilderNode;
  definition: NodeDefinition | undefined;
  onChangeParam: (key: string, value: unknown) => void;
  onChangeMeta: (patch: Partial<BuilderNodeData>) => void;
  onDelete: () => void;
  onTest: () => void;
  testing: boolean;
}) {
  const t = useText();
  if (!definition) {
    return (
      <div className="p-4 text-xs text-rose-300">
        Unknown node type: {node.data.nodeType}
      </div>
    );
  }
  const basic = definition.params.filter((param) => !param.advanced);
  const advanced = definition.params.filter((param) => param.advanced);
  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-line p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] text-slate-500">
            {node.id}
          </span>
          <RiskBadge risk={definition.risk} />
        </div>
        <h2 className="mt-1.5 text-sm font-semibold text-slate-100">
          {definition.label}
        </h2>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
          {definition.description}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge className="border-slate-500/30 bg-slate-500/10 text-slate-400">
            {t(definition.category)}
          </Badge>
          {definition.requiresApproval && (
            <Badge className="border-amber-400/30 bg-amber-400/10 text-amber-200">
              {t("approval gate", "gerbang persetujuan")}
            </Badge>
          )}
          {definition.custom && (
            <Badge className="border-cyan-400/30 bg-cyan-400/10 text-cyan-200">
              {t("custom", "khusus")}
            </Badge>
          )}
        </div>
      </div>

      <div className="space-y-3 border-b border-line p-3">
        <label className="block">
          <span className="mb-1 block text-[10px] uppercase tracking-[0.12em] text-slate-500">
            {t("Display label", "Label tampilan")}
          </span>
          <input
            value={node.data.label ?? ""}
            onChange={(event) => onChangeMeta({ label: event.target.value })}
            placeholder={definition.label}
            className="w-full rounded-md border border-line bg-[#0b111c] px-2 py-1.5 text-xs text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
          />
        </label>
      </div>

      <div className="space-y-3 p-3">
        <p className="text-[10px] uppercase tracking-[0.14em] text-slate-500">
          {t("Parameters", "Parameter")}
        </p>
        {basic.length === 0 && (
          <p className="text-[11px] text-slate-600">{t("No editable parameters.", "Tidak ada parameter yang dapat diubah.")}</p>
        )}
        {basic.map((param) => (
          <ParamField
            key={param.key}
            param={param}
            value={node.data.params[param.key]}
            onChange={(value) => onChangeParam(param.key, value)}
          />
        ))}
        {advanced.length > 0 && (
          <details className="rounded-md border border-line bg-white/[0.02] px-2 py-1.5">
            <summary className="cursor-pointer text-[10px] uppercase tracking-[0.12em] text-slate-500">
              {t("Advanced", "Lanjutan")} ({advanced.length})
            </summary>
            <div className="mt-2 space-y-3">
              {advanced.map((param) => (
                <ParamField
                  key={param.key}
                  param={param}
                  value={node.data.params[param.key]}
                  onChange={(value) => onChangeParam(param.key, value)}
                />
              ))}
            </div>
          </details>
        )}

        <label className="block">
          <span className="mb-1 block text-[10px] uppercase tracking-[0.12em] text-slate-500">
            {t("Note", "Catatan")}
          </span>
          <textarea
            value={node.data.note ?? ""}
            onChange={(event) => onChangeMeta({ note: event.target.value })}
            rows={2}
            placeholder={t("Why this node exists…", "Tujuan simpul ini…")}
            className="w-full resize-y rounded-md border border-line bg-[#0b111c] px-2 py-1.5 text-xs text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
          />
        </label>

        <div>
          <p className="mb-1 text-[10px] uppercase tracking-[0.12em] text-slate-500">
            {t("Ports", "Port")}
          </p>
          <div className="space-y-1">
            {definition.inputs.map((port) => (
              <div
                key={`in-${port.id}`}
                className="flex items-center justify-between rounded-md border border-line bg-white/[0.02] px-2 py-1"
              >
                <span className="text-[10px] text-slate-400">
                  ← {port.label}
                </span>
                <span
                  className="font-mono text-[9px]"
                  style={{ color: DATA_TYPES[port.type].color }}
                >
                  {DATA_TYPES[port.type].label}
                </span>
              </div>
            ))}
            {definition.outputs.map((port) => (
              <div
                key={`out-${port.id}`}
                className="flex items-center justify-between rounded-md border border-line bg-white/[0.02] px-2 py-1"
              >
                <span className="text-[10px] text-slate-400">
                  {port.label} →
                </span>
                <span
                  className="font-mono text-[9px]"
                  style={{ color: DATA_TYPES[port.type].color }}
                >
                  {DATA_TYPES[port.type].label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-auto flex items-center gap-2 border-t border-line p-3">
        <button
          type="button"
          onClick={onTest}
          disabled={testing || definition.runnable === false}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-cyan-400/30 bg-cyan-400/10 px-2 py-1.5 text-[11px] text-cyan-100 transition hover:bg-cyan-400/20 disabled:opacity-40"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FlaskConical className="h-3.5 w-3.5" />
          )}
          {t("Test node", "Uji simpul")}
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="rounded-md border border-line bg-white/5 p-1.5 text-slate-400 transition hover:border-rose-400/30 hover:text-rose-300"
          aria-label={t("Delete node", "Hapus simpul")}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

function ParamField({
  param,
  value,
  onChange,
}: {
  param: ParamDef;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const label = (
    <span className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-[0.12em] text-slate-500">
      <span>
        {param.label}
        {param.required && <span className="ml-1 text-rose-400">*</span>}
      </span>
      <span className="font-mono text-[9px] normal-case tracking-normal text-slate-600">
        {param.type}
      </span>
    </span>
  );
  if (param.type === "boolean") {
    return (
      <label className="flex cursor-pointer items-center justify-between gap-2">
        <span className="text-[11px] text-slate-300">{param.label}</span>
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(event) => onChange(event.target.checked)}
          className="h-3.5 w-3.5 accent-cyan-400"
        />
      </label>
    );
  }
  if (param.type === "select") {
    return (
      <label className="block">
        {label}
        <select
          value={String(value ?? param.default ?? "")}
          onChange={(event) => onChange(event.target.value)}
          className="w-full rounded-md border border-line bg-[#0b111c] px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-400/40"
        >
          {(param.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {param.description && (
          <span className="mt-1 block text-[10px] text-slate-600">
            {param.description}
          </span>
        )}
      </label>
    );
  }
  if (param.type === "number") {
    return (
      <label className="block">
        {label}
        <input
          type="number"
          value={value === undefined || value === null ? "" : String(value)}
          min={param.min}
          max={param.max}
          step={param.step ?? 1}
          onChange={(event) => {
            const raw = event.target.value;
            onChange(raw === "" ? "" : Number(raw));
          }}
          className="w-full rounded-md border border-line bg-[#0b111c] px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-400/40"
        />
        {param.description && (
          <span className="mt-1 block text-[10px] text-slate-600">
            {param.description}
          </span>
        )}
      </label>
    );
  }
  if (param.type === "textarea") {
    return (
      <label className="block">
        {label}
        <textarea
          value={String(value ?? "")}
          onChange={(event) => onChange(event.target.value)}
          rows={4}
          placeholder={param.placeholder}
          className="w-full resize-y rounded-md border border-line bg-[#0b111c] px-2 py-1.5 font-mono text-[11px] text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
        />
        {param.description && (
          <span className="mt-1 block text-[10px] text-slate-600">
            {param.description}
          </span>
        )}
      </label>
    );
  }
  if (param.type === "json") {
    return (
      <JsonParam
        param={param}
        value={value}
        onChange={onChange}
      />
    );
  }
  return (
    <label className="block">
      {label}
      <input
        value={String(value ?? "")}
        onChange={(event) => onChange(event.target.value)}
        placeholder={param.placeholder}
        className="w-full rounded-md border border-line bg-[#0b111c] px-2 py-1.5 text-xs text-slate-200 outline-none placeholder:text-slate-600 focus:border-cyan-400/40"
      />
      {param.description && (
        <span className="mt-1 block text-[10px] text-slate-600">
          {param.description}
        </span>
      )}
    </label>
  );
}

function JsonParam({
  param,
  value,
  onChange,
}: {
  param: ParamDef;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const [text, setText] = useState(() => {
    try {
      return JSON.stringify(value ?? param.default ?? {}, null, 2);
    } catch {
      return "{}";
    }
  });
  const [invalid, setInvalid] = useState(false);
  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-[0.12em] text-slate-500">
        <span>{param.label}</span>
        <span
          className={cn(
            "font-mono text-[9px] normal-case tracking-normal",
            invalid ? "text-rose-400" : "text-slate-600",
          )}
        >
          json
        </span>
      </span>
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          try {
            onChange(JSON.parse(text));
            setInvalid(false);
          } catch {
            setInvalid(true);
          }
        }}
        rows={4}
        className={cn(
          "w-full resize-y rounded-md border bg-[#0b111c] px-2 py-1.5 font-mono text-[11px] text-slate-200 outline-none",
          invalid ? "border-rose-400/50" : "border-line focus:border-cyan-400/40",
        )}
      />
      {param.description && (
        <span className="mt-1 block text-[10px] text-slate-600">
          {param.description}
        </span>
      )}
    </label>
  );
}
