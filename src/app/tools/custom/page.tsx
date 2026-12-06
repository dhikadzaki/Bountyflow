"use client";
import { useText } from "@/components/language";

import { useCallback, useEffect, useState } from "react";
import {
  Braces,
  Loader2,
  Plus,
  Save,
  Terminal,
  Trash2,
  TriangleAlert,
  Wrench,
  X,
} from "lucide-react";
import { api, cn } from "@/lib/client";
import { DATA_TYPES, type CustomToolRecord, type PortDef } from "@/lib/types";
import { Badge, Empty, PageHeader } from "@/components/ui";

const CATEGORIES = [
  "Reconnaissance",
  "Web Discovery",
  "Signal Extraction",
  "Targeted Detector",
  "Verification",
  "Vuln Scanning",
  "Exploitation",
  "Custom",
];

interface PortDraft {
  id: string;
  label: string;
  type: keyof typeof DATA_TYPES;
  required: boolean;
  description: string;
}

interface FormState {
  id?: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  language: "bash" | "python";
  command: string;
  parserMode: "lines" | "json" | "regex";
  jsonPath: string;
  regex: string;
  group: number;
  inputs: PortDraft[];
  outputs: PortDraft[];
  paramsText: string;
}

function emptyForm(): FormState {
  return {
    name: "",
    description: "",
    category: "Custom",
    icon: "Wrench",
    language: "bash",
    command: "",
    parserMode: "lines",
    jsonPath: "",
    regex: "",
    group: 1,
    inputs: [
      { id: "in", label: "Input", type: "url-list", required: true, description: "" },
    ],
    outputs: [
      { id: "out", label: "Results", type: "url-list", required: false, description: "" },
    ],
    paramsText: "[]",
  };
}

function fromTool(tool: CustomToolRecord): FormState {
  return {
    id: tool.id,
    name: tool.name,
    description: tool.description,
    category: tool.category,
    icon: tool.icon,
    language: tool.language,
    command: tool.command,
    parserMode: tool.parser.mode,
    jsonPath: tool.parser.jsonPath ?? "",
    regex: tool.parser.regex ?? "",
    group: tool.parser.group ?? 1,
    inputs: tool.inputs.map((port) => ({
      id: port.id,
      label: port.label,
      type: port.type,
      required: Boolean(port.required),
      description: port.description ?? "",
    })),
    outputs: tool.outputs.map((port) => ({
      id: port.id,
      label: port.label,
      type: port.type,
      required: Boolean(port.required),
      description: port.description ?? "",
    })),
    paramsText: JSON.stringify(tool.params, null, 2),
  };
}

function toPorts(drafts: PortDraft[]): PortDef[] {
  return drafts
    .filter((draft) => draft.id.trim())
    .map((draft) => ({
      id: draft.id.trim(),
      label: draft.label.trim() || draft.id.trim(),
      type: draft.type,
      required: draft.required || undefined,
      description: draft.description.trim() || undefined,
    }));
}

export default function CustomToolsPage() {
  const t = useText();
  const [tools, setTools] = useState<CustomToolRecord[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await api<{ tools: CustomToolRecord[] }>(
        "/api/custom-tools",
      );
      setTools(response.tools);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tools");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  function selectTool(tool: CustomToolRecord) {
    setSelected(tool.id);
    setForm(fromTool(tool));
    setError("");
    setNotice("");
  }

  function newTool() {
    setSelected(null);
    setForm(emptyForm());
    setError("");
    setNotice("");
  }

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function updatePort(
    side: "inputs" | "outputs",
    index: number,
    patch: Partial<PortDraft>,
  ) {
    setForm((current) => ({
      ...current,
      [side]: current[side].map((port, portIndex) =>
        portIndex === index ? { ...port, ...patch } : port,
      ),
    }));
  }

  async function save() {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (!form.name.trim()) throw new Error("Tool name is required");
      if (!form.command.trim()) throw new Error("Command is required");
      const inputs = toPorts(form.inputs);
      const outputs = toPorts(form.outputs);
      if (outputs.length === 0) throw new Error("At least one output port is required");
      let params: unknown;
      try {
        params = JSON.parse(form.paramsText || "[]");
      } catch {
        throw new Error("Parameters must be valid JSON");
      }
      if (!Array.isArray(params)) throw new Error("Parameters must be a JSON array");
      if (form.parserMode === "regex") {
        try {
          new RegExp(form.regex || "(.*)");
        } catch {
          throw new Error("Parser regex is invalid");
        }
      }
      const payload = {
        name: form.name,
        description: form.description,
        category: form.category,
        icon: form.icon || "Wrench",
        language: form.language,
        command: form.command,
        inputs,
        outputs,
        params,
        parser:
          form.parserMode === "json"
            ? { mode: "json", jsonPath: form.jsonPath || undefined }
            : form.parserMode === "regex"
              ? {
                  mode: "regex",
                  regex: form.regex || "(.*)",
                  group: form.group,
                }
              : { mode: "lines" },
      };
      const response = await api<{ tool: CustomToolRecord }>(
        form.id ? `/api/custom-tools/${form.id}` : "/api/custom-tools",
        {
          method: form.id ? "PUT" : "POST",
          body: JSON.stringify(payload),
        },
      );
      setSelected(response.tool.id);
      setForm(fromTool(response.tool));
      setNotice(`Saved ${response.tool.name}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save tool");
    } finally {
      setSaving(false);
    }
  }

  async function remove(tool: CustomToolRecord) {
    if (
      !window.confirm(
        `Delete custom tool "${tool.name}"? Existing workflow versions will fail to resolve it.`,
      )
    ) {
      return;
    }
    try {
      await api(`/api/custom-tools/${tool.id}`, { method: "DELETE" });
      if (selected === tool.id) newTool();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete tool");
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-5 py-7 lg:px-8">
      <PageHeader
        eyebrow="Extensibility"
        title="Custom tools"
        description="Wrap any bash or python command as a typed workflow node. Inputs are injected as JSON; stdout is parsed into a chosen port type."
        actions={
          <button
            type="button"
            onClick={newTool}
            className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/15 px-3 py-2 text-sm font-medium text-cyan-100 transition hover:bg-cyan-400/25"
          >
            <Plus className="h-4 w-4" /> {t("New tool", "Alat baru")}
          </button>
        }
      />

      {(error || notice) && (
        <div
          className={cn(
            "mt-4 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm",
            error
              ? "border-rose-400/30 bg-rose-400/10 text-rose-200"
              : "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
          )}
        >
          {error ? (
            <TriangleAlert className="h-4 w-4" />
          ) : (
            <Braces className="h-4 w-4" />
          )}
          {error || notice}
          <button
            type="button"
            onClick={() => {
              setError("");
              setNotice("");
            }}
            className="ml-auto opacity-60 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="mt-5 grid gap-4 lg:grid-cols-[320px_1fr]">
        <aside className="space-y-2">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> {t("Loading tools…", "Memuat alat…")}
            </div>
          ) : tools.length === 0 ? (
            <Empty
              icon={<Wrench className="h-6 w-6" />}
              title="No custom tools"
              body="Create one to make any CLI part of your graph with typed ports."
            />
          ) : (
            tools.map((tool) => (
              <div
                key={tool.id}
                role="button"
                tabIndex={0}
                onClick={() => selectTool(tool)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") selectTool(tool);
                }}
                className={cn(
                  "card flex cursor-pointer items-start gap-2 p-3 transition",
                  selected === tool.id
                    ? "border-cyan-400/40 ring-1 ring-cyan-400/20"
                    : "hover:border-white/20",
                )}
              >
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-line bg-white/5">
                  <Terminal className="h-3.5 w-3.5 text-emerald-300" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-slate-200">
                    {tool.name}
                  </p>
                  <p className="truncate text-[10px] text-slate-500">
                    {tool.category} · {tool.language} · {tool.outputs.length} out
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    void remove(tool);
                  }}
                  className="text-slate-600 hover:text-rose-300"
                  aria-label={t("Delete tool", "Hapus alat")}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </aside>

        <section className="card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                {form.id ? t("Edit tool", "Ubah alat") : t("New tool", "Alat baru")}
              </h2>
              <p className="text-[10px] text-slate-500">
                {form.id ? (
                  <span className="font-mono">{form.id}</span>
                ) : (
                  "A stable custom-* id is generated on save."
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {form.id && (
                <Badge className="border-cyan-400/30 bg-cyan-400/10 text-cyan-200">
                  custom node
                </Badge>
              )}
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-400/15 px-3 py-1.5 text-xs font-medium text-cyan-100 transition hover:bg-cyan-400/25 disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                {t("Save tool", "Simpan alat")}
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <Field label="Name">
              <input
                value={form.name}
                onChange={(event) => update("name", event.target.value)}
                placeholder="My recon wrapper"
                className="input"
              />
            </Field>
            <Field label="Category">
              <select
                value={form.category}
                onChange={(event) => update("category", event.target.value)}
                className="input"
              >
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Description">
              <input
                value={form.description}
                onChange={(event) => update("description", event.target.value)}
                placeholder="What does this node do?"
                className="input"
              />
            </Field>
            <Field label="Language">
              <select
                value={form.language}
                onChange={(event) =>
                  update("language", event.target.value as "bash" | "python")
                }
                className="input"
              >
                <option value="bash">bash</option>
                <option value="python">python</option>
              </select>
            </Field>
          </div>

          <div className="mt-4">
            <Field
              label="Command"
              hint="Placeholders: {{input_json}} injects the full input payload; {{paramKey}} injects a shell-quoted parameter. stdin also receives input JSON."
            >
              <textarea
                value={form.command}
                onChange={(event) => update("command", event.target.value)}
                rows={5}
                placeholder={
                  form.language === "bash"
                    ? 'printf \'%s\' "{{input_json}}" | jq -r \'.[]\' | httpx -silent -threads {{threads}}'
                    : 'python3 my_script.py --input \'{{input_json}}\''
                }
                className="input font-mono text-[11px]"
              />
            </Field>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <PortEditor
              title="Input ports"
              ports={form.inputs}
              onChange={(index, patch) => updatePort("inputs", index, patch)}
              onAdd={() =>
                setForm((current) => ({
                  ...current,
                  inputs: [
                    ...current.inputs,
                    {
                      id: `in${current.inputs.length + 1}`,
                      label: "Input",
                      type: "url-list",
                      required: false,
                      description: "",
                    },
                  ],
                }))
              }
              onRemove={(index) =>
                setForm((current) => ({
                  ...current,
                  inputs: current.inputs.filter((_, item) => item !== index),
                }))
              }
            />
            <PortEditor
              title="Output ports"
              ports={form.outputs}
              onChange={(index, patch) => updatePort("outputs", index, patch)}
              onAdd={() =>
                setForm((current) => ({
                  ...current,
                  outputs: [
                    ...current.outputs,
                    {
                      id: `out${current.outputs.length + 1}`,
                      label: "Output",
                      type: "url-list",
                      required: false,
                      description: "",
                    },
                  ],
                }))
              }
              onRemove={(index) =>
                setForm((current) => ({
                  ...current,
                  outputs: current.outputs.filter((_, item) => item !== index),
                }))
              }
            />
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <Field label="Output parser">
              <select
                value={form.parserMode}
                onChange={(event) =>
                  update(
                    "parserMode",
                    event.target.value as FormState["parserMode"],
                  )
                }
                className="input"
              >
                <option value="lines">lines (one item per line)</option>
                <option value="json">json (parse stdout)</option>
                <option value="regex">regex (capture group)</option>
              </select>
            </Field>
            {form.parserMode === "json" ? (
              <Field label="JSON path" hint="Dot path inside parsed JSON, e.g. data.items">
                <input
                  value={form.jsonPath}
                  onChange={(event) => update("jsonPath", event.target.value)}
                  className="input font-mono text-[11px]"
                />
              </Field>
            ) : form.parserMode === "regex" ? (
              <div className="grid grid-cols-[1fr_80px] gap-2">
                <Field label="Regex">
                  <input
                    value={form.regex}
                    onChange={(event) => update("regex", event.target.value)}
                    className="input font-mono text-[11px]"
                  />
                </Field>
                <Field label="Group">
                  <input
                    type="number"
                    min={0}
                    value={form.group}
                    onChange={(event) =>
                      update("group", Number(event.target.value))
                    }
                    className="input"
                  />
                </Field>
              </div>
            ) : (
              <div className="flex items-end text-[11px] text-slate-500">
                Each non-empty stdout line becomes an item.
              </div>
            )}
          </div>

          <div className="mt-4">
            <Field
              label="Parameters (JSON array of ParamDef)"
              hint='Example: [{"key":"threads","label":"Threads","type":"number","default":20}]'
            >
              <textarea
                value={form.paramsText}
                onChange={(event) => update("paramsText", event.target.value)}
                rows={4}
                className="input font-mono text-[11px]"
              />
            </Field>
          </div>

          <div className="mt-4 rounded-lg border border-line bg-white/[0.02] p-3 text-[11px] leading-relaxed text-slate-500">
            <p className="mb-1 text-slate-400">Execution notes</p>
            <p>· Custom nodes run with a 120s default timeout in /tmp.</p>
            <p>· They are marked intrusive and require a Scope Guard upstream.</p>
            <p>· Use <span className="font-mono text-slate-300">{"{{input_json}}"}</span> for structured input, or rely on stdin.</p>
            <p>· Output is parsed into the first output port.</p>
          </div>
        </section>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  const t = useText();
  return (
    <label className="block">
      <span className="mb-1 block text-[10px] uppercase tracking-[0.12em] text-slate-500">
        {t(label)}
      </span>
      {children}
      {hint && (
        <span className="mt-1 block text-[10px] leading-relaxed text-slate-600">
          {t(hint)}
        </span>
      )}
    </label>
  );
}

function PortEditor({
  title,
  ports,
  onChange,
  onAdd,
  onRemove,
}: {
  title: string;
  ports: PortDraft[];
  onChange: (index: number, patch: Partial<PortDraft>) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
}) {
  const t = useText();
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-[0.12em] text-slate-500">
          {t(title)}
        </span>
        <button
          type="button"
          onClick={onAdd}
          className="inline-flex items-center gap-1 text-[10px] text-cyan-300 hover:text-cyan-200"
        >
          <Plus className="h-3 w-3" /> {t("add", "tambah")}
        </button>
      </div>
      <div className="space-y-1.5">
        {ports.map((port, index) => (
          <div
            key={`${port.id}-${index}`}
            className="rounded-md border border-line bg-white/[0.02] p-1.5"
          >
            <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
              <input
                value={port.id}
                onChange={(event) => onChange(index, { id: event.target.value })}
                placeholder="id"
                className="rounded border border-line bg-[#0b111c] px-1.5 py-1 font-mono text-[10px] text-slate-200 outline-none focus:border-cyan-400/40"
              />
              <input
                value={port.label}
                onChange={(event) =>
                  onChange(index, { label: event.target.value })
                }
                placeholder="label"
                className="rounded border border-line bg-[#0b111c] px-1.5 py-1 text-[10px] text-slate-200 outline-none focus:border-cyan-400/40"
              />
              <button
                type="button"
                onClick={() => onRemove(index)}
                className="rounded border border-line px-1.5 text-slate-500 hover:text-rose-300"
                aria-label="Remove port"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            <div className="mt-1.5 flex items-center gap-1.5">
              <select
                value={port.type}
                onChange={(event) =>
                  onChange(index, {
                    type: event.target.value as PortDraft["type"],
                  })
                }
                className="flex-1 rounded border border-line bg-[#0b111c] px-1.5 py-1 text-[10px] text-slate-300 outline-none focus:border-cyan-400/40"
              >
                {Object.entries(DATA_TYPES).map(([type, meta]) => (
                  <option key={type} value={type}>
                    {meta.label}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-[10px] text-slate-500">
                <input
                  type="checkbox"
                  checked={port.required}
                  onChange={(event) =>
                    onChange(index, { required: event.target.checked })
                  }
                  className="h-3 w-3 accent-cyan-400"
                />
                required
              </label>
            </div>
          </div>
        ))}
        {ports.length === 0 && (
          <p className="rounded-md border border-dashed border-line px-2 py-3 text-center text-[10px] text-slate-600">
            No ports
          </p>
        )}
      </div>
    </div>
  );
}
