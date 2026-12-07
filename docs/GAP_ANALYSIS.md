# Charter Gap Analysis — Baseline

This is a source and build review, not proof that runtime isolation or security behavior works.

| Capability | Classification | Evidence and risk |
|---|---|---|
| Visual workflow builder | Implemented, unverified | React Flow editor exists; graph validation exists. |
| Typed ports | Implemented, unverified | Port compatibility and graph cycle checks exist. Runtime serialization still needs fixtures. |
| Workflow versioning | Implemented, unverified | Flow versions, hashes, and pinned run versions exist. |
| DAG execution | Implemented, unverified | In-process engine supports concurrency, loops, checkpoints, resume, and cancellation. Runtime concurrency edge cases remain. |
| Docker per run | Partially implemented | Tool execution invokes ephemeral Docker containers, but Docker availability and startup failures need negative testing. |
| Host fallback | Contradictory risk | `runTool` ultimately invokes Docker, but Docker CLI execution is spawned on the host and unavailable Docker is handled as an error. No verified fallback to target binaries exists. |
| Network scope | Partially implemented | Scope Guard and target validation exist. Docker network policy depends on external `BOUNTYFLOW_EGRESS_NETWORK`; enforcement needs controlled network fixtures. |
| gVisor | Missing | No runtime or profile selection found. |
| HITL | Implemented, unverified | Approval nodes and exploit/risk gates pause runs and resume by node. Rejection/cancellation and stale approval need lifecycle testing. |
| Proxy sidecar | Missing | No HTTP proxy or sidecar implementation found. |
| Differential verifier | Implemented, unverified | Baseline, soft-404, and comparison logic exists. Golden-dataset validation is missing. |
| OOB verifier | Partially implemented | Data coverage recognizes OOB fields, but callback collection infrastructure needs verification. |
| Scoring engine | Implemented, unverified | Deterministic thresholds split findings, but confidence is not verification proof. |
| Per-class metrics | Partially implemented | Per-signal counts and reviewed/verified ratios exist. Precision/recall/golden coverage are not complete. |
| Hash-chained audit | Partially implemented | Node run prev/hash chains exist for persisted completions. Run events are sequenced and run-scoped but are not integrated in the same chain. |
| Audit throughout lifecycle | Partially implemented | Run and node events cover many lifecycle phases, but failure paths and cross-event integrity are inconsistent. |
| Evidence | Implemented, unverified | Evidence files and artifacts exist; artifact integrity and provenance need verification. |
| Custom tools | Implemented, unverified | Custom tool records and Docker execution exist; image trust, command policy, parser hardening, and lifecycle tests need work. |
| Inconclusive status | Missing | Current finding states are verified, review, filtered, false_positive; `inconclusive` is not a first-class state. |
| Fail-closed audit | Missing | Audit write failures do not appear to stop execution. |
| Golden datasets | Missing | No reproducible test dataset or precision/recall suite found in the repository baseline. |

## Highest-priority violations

1. Docker/network fail-closed behavior is not empirically proven.
2. Audit events and node hashes are not a complete lifecycle integrity chain.
3. `inconclusive` is absent as a finding state.
4. Verification evidence and HTTP/Docker behavior lack controlled test fixtures.
5. Custom image and custom command trust boundaries need explicit policy.
