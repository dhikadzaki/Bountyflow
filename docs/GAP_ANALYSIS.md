# Charter Gap Analysis

This classification combines source review, controlled unit tests, production build results, API smoke tests, a real Docker integration fixture, and an engine E2E run through 2026-12-08. External egress now passes through a scope-enforcing per-run gateway; it has been verified against `example.com` only.

| Capability | Classification | Evidence and risk |
|---|---|---|
| Visual workflow builder | Implemented, tested | React Flow editor supports typed connections, compatibility validation, cycle rejection, reconnect, and detach; browser interaction checks passed in the preceding UI session. |
| Typed ports | Implemented, tested | Graph compatibility and cycle behavior have controlled tests; persisted runtime serialization still lacks a dedicated fixture. |
| Workflow versioning | Implemented, unverified | Flow versions, hashes, and pinned run versions exist; lifecycle compatibility fixtures are still missing. |
| DAG execution | Implemented, unverified | In-process engine supports concurrency, loops, checkpoints, resume, and cancellation; concurrency and recovery edge cases remain untested. |
| Docker per run | Implemented, tested | Negative preflight paths and real ephemeral execution pass. Integration verifies internal fixture access, timeout cleanup, non-root/read-only/capability/resource arguments, and no host fallback. |
| Host fallback | Implemented, tested | Tool execution uses Docker and the unavailable-runtime test/API smoke test deny execution. No fallback to host scanner binaries was observed. |
| Network scope | Implemented, partially verified | Application scope checks, deny-external networking, and scope/port enforcement in the gateway are tested. Engine E2E reached `example.com` with `httpx 200`. Arbitrary redirect escape, authorized bounty targets, and non-HTTP protocols are unverified. |
| gVisor | Missing | No runtime or profile selection found. |
| HITL | Partially verified | Approval nodes and risk gates pause runs. Rejection is tested to skip the gate and cancel the run; stale approval and full resume lifecycle remain untested. |
| Proxy sidecar | Implemented, partially verified | Per-run authenticated HTTP/CONNECT gateway enforces scope, ports, and public DNS; integration and E2E tests pass. Firewall prerequisite is persisted, but tool-specific proxy flag coverage beyond `httpx` is unverified. |
| Differential verifier | Implemented, unverified | Baseline, soft-404, and comparison logic exists. No differential score bonus is emitted without a baseline, but golden-dataset validation is missing. |
| OOB verifier | Partially implemented | Data coverage recognizes OOB fields, but callback collection infrastructure is not verified. |
| Scoring engine | Implemented, unverified | Deterministic thresholds split findings, but confidence is not verification proof. |
| Per-class metrics | Partially implemented | Per-signal counts and reviewed/verified ratios exist. Precision/recall and golden coverage are incomplete. |
| Hash-chained audit | Partially verified | Persisted node completions receive deterministic content hashes and prior hashes; a database-backed test now verifies the chain, and the engine E2E reports `valid: true`. Run events are still not part of one unified chain. |
| Audit throughout lifecycle | Partially implemented | Run and node events cover many phases, but cross-event integrity and all failure paths remain inconsistent. |
| Evidence | Partially verified | Evidence registration records SHA-256 metadata; controlled registration failure removes the orphan file and propagates the error. Full filesystem/database crash consistency is untested. |
| Custom tools | Partially verified | Custom commands use the hardened container profile with network `none`; real container lifecycle is tested. Command policy, parser hardening, and signed image provenance remain. |
| Inconclusive status | Missing | Current finding states are `verified`, `review`, `filtered`, and `false_positive`; `inconclusive` is not first-class. |
| Fail-closed audit | Partially verified | Node-completion audit persistence failures now propagate in controlled tests. This does not yet prove fail-closed behavior for every lifecycle audit write. |
| Golden datasets | Missing | No reproducible dataset or precision/recall suite exists. |
| Repository runtime-data hygiene | Partially remediated | Runtime DB/evidence are ignored and staged for untracking, with local backups retained. Prior commits still contain artifacts; history rewrite requires owner approval. |

## Highest-priority remaining gaps

1. Validate the gateway on one explicitly authorized external target: per-tool proxy flags beyond `httpx`, redirect scope enforcement, and denied out-of-scope behavior; never replace the internal network with unrestricted bridge/host networking.
2. Extend audit integrity to the full run lifecycle and test every persistence failure boundary.
3. Introduce the Charter-required first-class `inconclusive` state with compatible migration and UI/API coverage.
4. Add reproducible golden datasets for differential verification and per-class precision/recall.
5. Decide whether to purge historical runtime artifacts and coordinate any required credential rotation before rewriting shared history.
