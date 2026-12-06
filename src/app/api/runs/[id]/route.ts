import { connection } from "next/server";
import { errorJson, json } from "@/lib/server/api";
import {
  getFlowVersion,
  getRun,
  getRunApprovals,
  getRunEvents,
  getNodeRuns,
  listArtifacts,
  listFindings,
} from "@/lib/server/db";
import { verifyAuditChain } from "@/lib/server/engine";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  await connection();
  const { id } = await context.params;
  const run = getRun(id);
  if (!run) return errorJson("Run not found", 404);
  const url = new URL(request.url);
  const after = Number(url.searchParams.get("after") ?? 0);
  const version = getFlowVersion(run.flowId, run.flowVersion);
  const findings = listFindings({ runId: id, limit: 500 });
  const awaiting = getNodeRuns(id).filter(
    (nodeRun) => nodeRun.status === "awaiting_approval",
  );
  const pendingApproval =
    run.status === "awaiting_approval" ? (awaiting.at(-1) ?? null) : null;
  return json({
    run,
    graph: version?.graph ?? null,
    nodeRuns: getNodeRuns(id),
    events: getRunEvents(id, after, 2000),
    findings: findings.items,
    findingTotal: findings.total,
    artifacts: listArtifacts(id),
    approvals: getRunApprovals(id),
    audit: verifyAuditChain(id),
    pendingApproval: pendingApproval ?? null,
  });
}
