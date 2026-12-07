# BountyFlow Project Charter

## Identity

BountyFlow is a visual bug bounty workflow orchestration platform for authorized security research.

It is not a conventional scanner, autonomous hacking agent, Burp/Caido replacement, or collection of tools exposed through a GUI.

## Mission

Build a visual, tool-agnostic, reproducible workflow platform based on isolated execution, enforced scope boundaries, deterministic verification, human approval, and auditable evidence.

## Non-negotiable contracts

1. Visual workflow orchestration with typed connections.
2. Ephemeral container-based execution.
3. Application-level and network-level scope enforcement.
4. Mandatory human approval before exploitation.
5. Evidence-based deterministic verification.
6. Hash-chained execution audit trails.
7. Fail-closed security behavior.
8. No mandatory LLM dependency for core execution.

## Fail-closed behavior

- Docker unavailable: stop execution.
- Invalid scope: reject execution.
- Network policy unavailable or invalid: do not start the container.
- HITL approval pending: wait.
- Evidence insufficient: leave the finding inconclusive or review, never verified.
- Audit trail write failure: stop execution in a controlled manner.
- Verification engine failure: do not mark findings valid.
- Never silently fall back from Docker execution to the host.

## Finding states

Separate raw signals, candidates, verified findings, inconclusive findings, review findings, and rejected false positives. A confidence score alone does not establish verification.

## Measurement

- Precision = TP / (TP + FP)
- Verification rate = Verified / Total candidates
- Recall = TP / (TP + FN)

Preserve and measure inconclusive findings separately. Golden datasets must measure false negatives and valid findings lost by filtering.

## Trust boundaries

Untrusted inputs include third-party tools, custom Docker images, scanner output, target responses, imported workflows, evidence files, and custom-node configuration. Docker is not assumed to provide perfect isolation; host access, privileges, filesystem, networks, Docker daemon access, and image trust remain threats.

## Product claims

Use positioning: "Build Workflows. Isolate Execution. Verify Findings." Precision claims and competitor differences require empirical evidence. Do not claim zero false positives.

## Decision authority

This charter is the source of product intent. AGENTS.md defines engineering rules. Architecture, gap, threat, decision, and progress documents describe implementation and must remain consistent with this charter.
