import { connection } from "next/server";
import { errorJson } from "@/lib/server/api";
import { getFlow, getFlowVersion } from "@/lib/server/db";
import { topologicalOrder } from "@/lib/graph";

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function pyQuote(value: string): string {
  return JSON.stringify(value);
}

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const flowId = url.searchParams.get("flowId");
  const format = (url.searchParams.get("format") ?? "sh").toLowerCase();
  if (!flowId) return errorJson("flowId is required", 422);
  if (format !== "sh" && format !== "py") {
    return errorJson("format must be sh or py", 422);
  }
  const flow = getFlow(flowId);
  if (!flow) return errorJson("Flow not found", 404);
  const versionNumber = Number(url.searchParams.get("version") ?? flow.version);
  const version = getFlowVersion(flowId, versionNumber);
  if (!version) return errorJson("Flow version not found", 404);
  const graph = version.graph;
  const targetInput = graph.nodes.find(
    (node) => node.data.nodeType === "target-input",
  );
  const defaultTarget =
    String(targetInput?.data.params.targets ?? "")
      .split(/[\n,]/)[0]
      ?.trim() ?? "";
  const ordered = topologicalOrder(graph);
  const scope = graph.nodes
    .filter((node) => node.data.nodeType === "scope-guard")
    .map((node) => ({
      allow: String(node.data.params.allow ?? ""),
      deny: String(node.data.params.deny ?? ""),
    }));
  const lines: string[] = [];
  const stamp = new Date().toISOString();

  if (format === "sh") {
    lines.push("#!/usr/bin/env bash");
    lines.push("set -euo pipefail");
    lines.push("");
    lines.push(`# BountyFlow export — ${flow.name} (version ${versionNumber})`);
    lines.push(`# Graph hash: ${version.hash}`);
    lines.push(`# Generated: ${stamp}`);
    lines.push("# Scope is enforced by the BountyFlow server for every hop.");
    for (const guard of scope) {
      for (const entry of guard.allow.split("\n").filter(Boolean)) {
        lines.push(`# allow: ${entry.trim()}`);
      }
      for (const entry of guard.deny.split("\n").filter(Boolean)) {
        lines.push(`# deny: ${entry.trim()}`);
      }
    }
    lines.push("#");
    lines.push("# Pipeline (topological order):");
    ordered.forEach((node, index) => {
      const label = node.data.label ?? node.data.nodeType;
      lines.push(`#   ${index + 1}. [${node.data.nodeType}] ${label}`);
    });
    lines.push("");
    lines.push(
      'BASE_URL="${BOUNTYFLOW_BASE_URL:-http://127.0.0.1:3000}"',
    );
    lines.push(`FLOW_ID=${shQuote(flowId)}`);
    lines.push(`FLOW_VERSION=${versionNumber}`);
    lines.push('TARGET="${1:-}"');
    lines.push('if [ -z "$TARGET" ]; then');
    lines.push(`  TARGET=${shQuote(defaultTarget)}`);
    lines.push("fi");
    lines.push('if ! command -v jq >/dev/null 2>&1; then');
    lines.push('  echo "jq is required" >&2; exit 1');
    lines.push("fi");
    lines.push("");
    lines.push('echo "==> Starting BountyFlow run for $TARGET"');
    lines.push(
      'RESP=$(curl -fsS -X POST "$BASE_URL/api/flows/$FLOW_ID/run" \\',
    );
    lines.push('  -H "content-type: application/json" \\');
    lines.push(
      '  -d "{\\"target\\":\\"$TARGET\\",\\"version\\":$FLOW_VERSION}")',
    );
    lines.push('RUN_ID=$(printf "%s" "$RESP" | jq -r ".run.id")');
    lines.push(
      'echo "==> Run: $BASE_URL/runs/$RUN_ID"',
    );
    lines.push(
      'echo "$RESP" | jq -r \'.scope | "allow=\\(.allow|length) deny=\\(.deny|length)"\'',
    );
    lines.push("");
    lines.push("while true; do");
    lines.push(
      '  STATUS=$(curl -fsS "$BASE_URL/api/runs/$RUN_ID" | jq -r ".run.status")',
    );
    lines.push('  echo "    status: $STATUS"');
    lines.push("  case \"$STATUS\" in");
    lines.push("    completed|completed_with_errors|failed|cancelled) break ;;");
    lines.push(
      '    awaiting_approval) echo "Human approval required: $BASE_URL/runs/$RUN_ID" >&2; exit 3 ;;',
    );
    lines.push("  esac");
    lines.push("  sleep 5");
    lines.push("done");
    lines.push("");
    lines.push(
      'curl -fsS "$BASE_URL/api/runs/$RUN_ID" > "bountyflow-$RUN_ID.json"',
    );
    lines.push('echo "==> Saved bountyflow-$RUN_ID.json"');
    lines.push("");
  } else {
    lines.push("#!/usr/bin/env python3");
    lines.push('"""BountyFlow export."""');
    lines.push("");
    lines.push("import json");
    lines.push("import os");
    lines.push("import sys");
    lines.push("import time");
    lines.push("import urllib.request");
    lines.push("");
    lines.push(`# Flow: ${flow.name} (version ${versionNumber})`);
    lines.push(`# Graph hash: ${version.hash}`);
    lines.push(`# Generated: ${stamp}`);
    lines.push("# Scope is enforced by the BountyFlow server.");
    for (const guard of scope) {
      for (const entry of guard.allow.split("\n").filter(Boolean)) {
        lines.push(`# allow: ${entry.trim()}`);
      }
      for (const entry of guard.deny.split("\n").filter(Boolean)) {
        lines.push(`# deny: ${entry.trim()}`);
      }
    }
    lines.push("#");
    lines.push("# Pipeline (topological order):");
    ordered.forEach((node, index) => {
      const label = node.data.label ?? node.data.nodeType;
      lines.push(`#   ${index + 1}. [${node.data.nodeType}] ${label}`);
    });
    lines.push("");
    lines.push(
      'BASE_URL = os.environ.get("BOUNTYFLOW_BASE_URL", "http://127.0.0.1:3000")',
    );
    lines.push(`FLOW_ID = ${pyQuote(flowId)}`);
    lines.push(`FLOW_VERSION = ${versionNumber}`);
    lines.push(`DEFAULT_TARGET = ${pyQuote(defaultTarget)}`);
    lines.push("");
    lines.push("def call(method, path, payload=None):");
    lines.push("    data = json.dumps(payload).encode() if payload is not None else None");
    lines.push("    request = urllib.request.Request(");
    lines.push("        BASE_URL + path,");
    lines.push("        data=data,");
    lines.push("        method=method,");
    lines.push('        headers={"content-type": "application/json"},');
    lines.push("    )");
    lines.push("    with urllib.request.urlopen(request, timeout=60) as response:");
    lines.push('        return json.loads(response.read().decode("utf-8"))');
    lines.push("");
    lines.push("def main():");
    lines.push('    target = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_TARGET');
    lines.push('    response = call("POST", f"/api/flows/{FLOW_ID}/run", {');
    lines.push('        "target": target,');
    lines.push('        "version": FLOW_VERSION,');
    lines.push("    })");
    lines.push('    run_id = response["run"]["id"]');
    lines.push('    print(f"==> Run: {BASE_URL}/runs/{run_id}")');
    lines.push("    while True:");
    lines.push('        detail = call("GET", f"/api/runs/{run_id}")');
    lines.push('        status = detail["run"]["status"]');
    lines.push('        print(f"    status: {status}")');
    lines.push("        if status in (");
    lines.push('            "completed",');
    lines.push('            "completed_with_errors",');
    lines.push('            "failed",');
    lines.push('            "cancelled",');
    lines.push("        ):");
    lines.push("            break");
    lines.push("        if status == \"awaiting_approval\":");
    lines.push("            print(\"Human approval required: \" + BASE_URL + \"/runs/\" + run_id)");
    lines.push("            return 3");
    lines.push("        time.sleep(5)");
    lines.push('    filename = f"bountyflow-{run_id}.json"');
    lines.push("    with open(filename, \"w\", encoding=\"utf-8\") as handle:");
    lines.push("        json.dump(detail, handle, indent=2)");
    lines.push('    print(f"==> Saved {filename}")');
    lines.push("    return 0");
    lines.push("");
    lines.push("");
    lines.push('if __name__ == "__main__":');
    lines.push("    raise SystemExit(main())");
    lines.push("");
  }

  return Response.json({
    filename: `bountyflow-${flow.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")}-v${versionNumber}.${format}`,
    script: lines.join("\n"),
  });
}
