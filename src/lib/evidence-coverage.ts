import type { FindingRecord } from "./types";

type CheckState = "supported" | "missing" | "not_applicable";

export interface EvidenceCheck {
  state: CheckState;
  reference?: string;
}

export interface EvidenceCoverage {
  score: number;
  supported: number;
  applicable: number;
  checks: {
    control: EvidenceCheck;
    repeat: EvidenceCheck;
    poc: EvidenceCheck;
    oob: EvidenceCheck;
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** A comparator result without an actual baseline is not differential proof. */
export function hasDifferentialControl(evidence: Record<string, unknown>): boolean {
  const baseline = record(evidence.baseline);
  const diff = record(evidence.diff);
  return (
    text(baseline.probeUrl) &&
    typeof baseline.bodyHash === "string" &&
    /^[a-f0-9]{64}$/i.test(baseline.bodyHash) &&
    typeof baseline.status === "number" &&
    typeof diff.similarity === "number" &&
    Number.isFinite(diff.similarity) &&
    diff.similarity >= 0 && diff.similarity <= 1 &&
    typeof diff.diffPct === "number" &&
    Number.isFinite(diff.diffPct) &&
    diff.diffPct >= 0 && diff.diffPct <= 1 &&
    Math.abs(1 - diff.similarity - diff.diffPct) <= 0.002 &&
    diff.baselineStatus === baseline.status &&
    typeof diff.candidateStatus === "number"
  );
}

/** DCS counts structured evidence fields; it is not an artifact-integrity check or probability. */
export function assessEvidenceCoverage(
  finding: Pick<FindingRecord, "signalType" | "method" | "evidence" | "request">,
): EvidenceCoverage {
  const evidence = record(finding.evidence);
  const request = record(finding.request);
  const baseline = record(evidence.baseline);
  const repeat = record(evidence.reproduction);
  const attempts = Array.isArray(repeat.attempts) ? repeat.attempts : [];
  const outcomes = attempts.map((attempt) => record(attempt));
  const repeated =
    outcomes.length >= 2 &&
    outcomes.every(
      (attempt) => text(attempt.evidenceRef) && text(attempt.outcome),
    ) &&
    new Set(outcomes.map((attempt) => attempt.evidenceRef)).size === outcomes.length &&
    outcomes.every((attempt) => attempt.outcome === outcomes[0].outcome);
  const poc = record(evidence.poc);
  const oob = record(evidence.oob);
  const method = String(request.method ?? finding.method).toUpperCase();
  const http = /^https?:\/\//i.test(String(request.url ?? "")) ||
    ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(method);
  const blind = /(?:^|[-_])blind(?:$|[-_])/.test(finding.signalType);

  const checks: EvidenceCoverage["checks"] = {
    control: !http
      ? { state: "not_applicable" }
      : hasDifferentialControl(evidence)
        ? { state: "supported", reference: String(baseline.probeUrl) }
        : { state: "missing" },
    repeat: repeated
      ? { state: "supported", reference: String(outcomes[0].evidenceRef) }
      : { state: "missing" },
    poc: text(poc.scriptArtifact) && text(poc.replayArtifact)
      ? { state: "supported", reference: poc.replayArtifact }
      : { state: "missing" },
    oob: !blind
      ? { state: "not_applicable" }
      : text(oob.requestId) && text(oob.callbackId) && text(oob.callbackArtifact)
        ? { state: "supported", reference: oob.callbackArtifact }
        : { state: "missing" },
  };
  const applicable = Object.values(checks).filter(
    (check) => check.state !== "not_applicable",
  ).length;
  const supported = Object.values(checks).filter(
    (check) => check.state === "supported",
  ).length;
  return {
    score: applicable ? Math.round((supported / applicable) * 100) : 0,
    supported,
    applicable,
    checks,
  };
}
