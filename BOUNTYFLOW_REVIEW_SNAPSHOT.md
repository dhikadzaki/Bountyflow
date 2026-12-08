# BountyFlow Independent Review Snapshot

**Snapshot date:** 2026-12-07  
**Repository:** `/home/dhika/pentester`  
**Remote:** `https://github.com/dhikadzaki/Bountyflow.git`  
**Primary authority:** `PROJECT_CHARTER.md`  
**Scope:** Source review, Git state, local build/lint/type checks, and controlled API smoke tests. No source code was modified.

## Executive Conclusion

BountyFlow has a substantial visual editor, typed workflow model, in-process DAG engine, SQLite persistence, evidence records, and several verification heuristics. The production build, lint, and strict TypeScript check pass in the local environment.

However, the charter-critical container runtime is not validated in this environment. Docker is not installed: read-only Docker checks returned `docker: command not found`, and a live API call confirmed `/api/stats` throws `Docker runtime unavailable: spawn docker ENOENT`. This means Docker and network isolation must be classified as **PARTIAL**, not implemented-and-tested.

The repository also lacks an automated test framework/test script and test files, so unit, integration, container isolation, and workflow execution suites are not available. Several verification claims are source-level or heuristic-level only. The project should not be represented as empirically accurate or fail-closed until controlled runtime tests exist.

---

## 1. Repository Status

### Active branch

- Branch: `main`
- Remote tracking: `origin/main`
- Remote relationship: matching at HEAD

### Latest commit

- Full hash: `4463cb4e69ad9aec83cfe340ab8b6065bcfb51d7`
- Short hash: `4463cb4`
- Author date: `2026-12-07T15:57:11+07:00`
- Subject: `Update Bountyflow`

### Total commits

- `git rev-list --count HEAD`: **8**

### Working tree

- `git status --porcelain=v1`: empty
- `git status --short --branch`: `main...origin/main`, no changes
- Unstaged diff: none
- Staged diff: none
- Untracked files: none

A clean working tree was confirmed after the review and validation commands.

### 10 latest commits

| Hash | Date | Subject |
|---|---|---|
| `4463cb4e69ad9aec83cfe340ab8b6065bcfb51d7` | 2026-12-07T15:57:11+07:00 | Update Bountyflow |
| `1985b3de0baa18ecf736c9ba43691ac5a6094e43` | 2026-12-07T15:21:02+07:00 | Update Bountyflow |
| `4c192132b84d4e7bf60137a90f5fae7f7d21f3a6` | 2026-12-07T14:55:38+07:00 | Update Bountyflow |
| `ed11d5f778776e438db9f04938e2e32233b81b29` | 2026-12-07 08:26:14+07:00 | Update Bountyflow |
| `d23aa61bbb7e849bc7ab252fd446122512ab97d4` | 2026-12-07 05:59:16+07:00 | Merge branch 'main' of ... |
| `28009fc408a4b0bae505320d5c8b127aa3b1611b` | 2026-12-07 05:57:05+07:00 | Initial commit |
| `8579b75416dc966d9c560761eca2ca9b0425e8cd` | 2026-12-07 05:52:36+07:00 | Initial commit |
| `6da3eb13ce85ff90ae85658adffaacf79f55550a` | 2026-12-06 19:46:19+07:00 | Initial commit from Create Next App |

The repository has only 8 commits, and 7 commits are not `Initial commit` variants.

### Recent change

Latest commit `4463cb4` modified 8 documentation/governance files only:

- `AGENTS.md`: +30 lines
- `PROJECT_CHARTER.md`: +57 lines
- `SECURITY.md`: +22 lines
- `docs/ARCHITECTURE.md`: +43 lines
- `docs/DECISIONS.md`: +37 lines
- `docs/GAP_ANALYSIS.md`: +35 lines
- `docs/PROGRESS.md`: +41 lines
- `docs/THREAT_MODEL.md`: +63 lines

It did not change runtime source code.

### Uncommitted changes

None at snapshot time.

---

## 2. Current Implementation

### Directory structure

```text
AGENTS.md
PROJECT_CHARTER.md
SECURITY.md
README.md
package.json
next.config.ts
tsconfig.json
src/
  app/
    api/
      custom-tools/
      findings/
      flows/
      runs/
      templates/
      catalog/
      stats/
      export/
    findings/
    flows/
    runs/
    tools/custom/
    page.tsx
  components/
    editor/
    finding-detail.tsx
    run-detail.tsx
    shell.tsx
    ui.tsx
    language.tsx
  lib/
    server/
      api.ts
      db.ts
      engine.ts
      exec-types.ts
      executors.ts
      http.ts
      native.ts
      toolrun.ts
data/
  app.db*
  evidence/
    <run-id>/...
docs/
public/
```

There are 45 source files under `src` and 43 evidence/run directories under `data/evidence` at snapshot time.

### Technology stack

- Next.js `16.5.0`
- React `19.3.1`
- React Flow `@xyflow/react 13.0.3`
- Tailwind CSS `4.3.3`
- TypeScript `5.x` strict mode
- SQLite through Node `node:sqlite`, not an external database service
- Docker CLI is invoked by Node child-process APIs
- No Redis/Celery/FastAPI stack is present
- No LLM SDK is declared in `package.json`
- No explicit test runner dependency is present

Evidence: `package.json:1-20`, `tsconfig.json:2-24`, `next.config.ts:3-19`.

### Frontend architecture

The UI uses Next.js App Router pages and client components. The workflow editor is implemented with React Flow and includes node catalog, typed connection checks, canvas nodes, edge wiring, run status, finding detail, and custom-tool UI.

Relevant files:

- `src/components/editor/flow-editor.tsx`
- `src/components/editor/canvas-node.tsx`
- `src/components/editor/wire-edge.tsx`
- `src/components/editor/catalog-context.tsx`
- `src/app/flows/page.tsx`
- `src/app/runs/[id]/page.tsx`
- `src/app/findings/[id]/page.tsx`

### Backend architecture

The backend is an in-process Next.js API implementation rather than a separate service.

- API routes under `src/app/api/**`
- SQLite access in `src/lib/server/db.ts`
- DAG engine in `src/lib/server/engine.ts`
- Node executors in `src/lib/server/executors.ts`
- Docker process wrapper in `src/lib/server/toolrun.ts`
- HTTP scope and evidence in `src/lib/server/http.ts`

### Database and persistence

SQLite database: `data/app.db`, with WAL and SHM files.

Core tables:

- `flows`
- `flow_versions`
- `runs`
- `node_runs`
- `run_events`
- `findings`
- `known_fp_patterns`
- `custom_tools`
- `templates`
- `artifacts`

Relevant implementation:

```sql
CREATE TABLE IF NOT EXISTS runs (... scope_json TEXT, config_json TEXT,
 status TEXT, approvals_json TEXT ...);

CREATE TABLE IF NOT EXISTS node_runs (... status TEXT, input_json TEXT,
 output_json TEXT, stdout TEXT, stderr TEXT, exit_code INTEGER,
 hash TEXT, prev_hash TEXT, finished_at INTEGER, checkpoint INTEGER);

CREATE TABLE IF NOT EXISTS run_events (... seq INTEGER, ts INTEGER,
 level TEXT, node_id TEXT, message TEXT, data_json TEXT,
 UNIQUE(run_id, seq));
```

Source: `src/lib/server/db.ts:54-180`.

### Workflow execution engine

The engine:

1. Resolves pinned flow versions.
2. Validates the graph.
3. Derives scope from the graph/run.
4. Creates run and node records.
5. Tracks pending/running/completed/failed/skipped/approval states.
6. Executes ready DAG nodes concurrently.
7. Handles loops and checkpoints.
8. Supports cancellation, resume, run-from-node, and memoization.
9. Persists node completion hashes and run events.

Relevant source:

```ts
export async function startEngine(...) {
  if (CONTROLLERS.has(runId)) return;
  const controller = new AbortController();
  CONTROLLERS.set(runId, controller);
  await runEngine(runId, options, controller.signal);
}
```

Source: `src/lib/server/engine.ts:69-86`.

### Features that are source-confirmed

These features have direct implementation code, but source confirmation does not equal runtime validation:

- Visual React Flow canvas
- Flow creation and versioning
- Typed port compatibility checks
- Graph validation for cycles, unknown nodes, edges, scope nodes, target nodes, and loops
- Scope allow/deny matching
- Run pause/resume/cancel
- Human approval record storage
- Passive-only execution option
- Docker command construction and container resource flags
- Soft-404 baseline probing
- Differential response comparison
- Secret, header, IP, and path signal extraction
- Secret/live format checking
- Deterministic scoring and review/verified/filtered states
- Custom tool definitions and Docker shell execution
- Node-run hash chaining
- Evidence files and artifact database records
- Flow templates

---

## 3. Charter Compliance Matrix

Status meanings:

- **IMPLEMENTED & TESTED**: observed implementation and local runtime test evidence
- **IMPLEMENTED BUT UNTESTED**: implementation exists but no adequate runtime test exists
- **PARTIAL**: implementation exists only partially or with missing fail-closed guarantees
- **PLACEHOLDER**: UI or schema without meaningful execution
- **NOT IMPLEMENTED**: no relevant implementation found
- **ARCHITECTURAL CONFLICT**: implementation contradicts a charter contract

| Component | Status | Evidence and caveats |
|---|---|---|
| Visual workflow builder | IMPLEMENTED BUT UNTESTED | React Flow editor exists; routes compile and API smoke tests work. Runtime drag/drop and canvas behavior were not browser-tested. `src/components/editor/flow-editor.tsx:409-493`, `src/app/flows/page.tsx`. |
| Typed ports | IMPLEMENTED BUT UNTESTED | `outputType`, `inputType`, `connectionError`, and `canConnect` reject incompatible ports and cycles. Unit/browser runtime fixtures are absent. `src/lib/graph.ts:30-88`. |
| Workflow validation | IMPLEMENTED BUT UNTESTED | Duplicate IDs, unknown nodes, missing nodes, cycles, missing scope/target nodes, and loop validation exist. No dedicated test suite exercises failures. `src/lib/graph.ts:105-145`, `src/app/api/flows/[id]/run/route.ts:25-64`. |
| Docker ephemeral execution | PARTIAL | Docker CLI constructs ephemeral containers with `--rm`, read-only rootfs, cap dropping, memory/CPU/PID limits, nonroot user, tmpfs, and dedicated network. Docker is absent in the test environment. No preflight, image pull policy verification, or runtime isolation test exists. `src/lib/server/toolrun.ts:42-65,183-205`. |
| Safe, scan, and exploit profiles | PARTIAL | Risk levels and passive-only mode exist, but the requested named profiles are not a coherent first-class profile model. Exploit is gated; intrusive nodes are skipped only in passive mode. `src/lib/types.ts:24-27`, `src/lib/server/engine.ts:345-346,433-443`. |
| Network-level Scope Guard | PARTIAL | Application scope and redirect checks exist, but external Docker network policy correctness is not verified. `/api/stats` and tool execution fail because Docker is unavailable. `src/lib/scope.ts:99-148`, `src/lib/server/http.ts:110-153`, `src/lib/server/toolrun.ts:31-39`. |
| Human-in-the-loop approval | IMPLEMENTED BUT UNTESTED | Approval nodes and exploit/risk gates pause execution and store decisions. Rejection cancels. Resume and stale approval behavior need integration fixtures. `src/lib/server/engine.ts:433-525`, `src/app/api/runs/[id]/approve/route.ts:8-55`. |
| Proxy integration | NOT IMPLEMENTED | No HTTP proxy sidecar or proxy configuration is found. HTTP uses Node `fetch`; Docker tools use Docker networking. |
| Deterministic verification | PARTIAL | Multiple format/content checks and deterministic scoring exist, but there is no golden dataset, verification failure policy, or empirical precision test. `src/lib/server/executors.ts:1498-1684,1719-1879`. |
| Differential comparator | IMPLEMENTED BUT UNTESTED | Baseline and candidate similarity, exact hash, header, length, and status checks exist. Heuristics are not empirically validated. `src/lib/server/executors.ts:1390-1493`. |
| Soft-404 baseline | IMPLEMENTED BUT UNTESTED | Random-path probes, baseline selection, and evidence JSON exist. No controlled wildcard/404 fixture suite exists. `src/lib/server/executors.ts:1295-1388`. |
| OOB verification | PLACEHOLDER/PARTIAL | Evidence coverage requires structured `requestId`, `callbackId`, and callback artifact fields, but no callback collector or correlation service is implemented. `src/lib/evidence-coverage.ts:71-92`. |
| Scoring engine | IMPLEMENTED BUT UNTESTED | Weighted deterministic/context/freshness score and threshold routing exist. Thresholds promote findings to verified only with differential control, but scoring output is not empirical verification. `src/lib/server/executors.ts:1719-1879`. |
| Precision per signal class | PLACEHOLDER/PARTIAL | `getSignalStats` reports a `verified/total` fraction labeled `precision`, not true TP/(TP+FP). It omits false-negative and recall measurement. `src/lib/server/db.ts:1010-1040`, `src/app/page.tsx`. |
| Custom nodes | IMPLEMENTED BUT UNTESTED | Custom tools are persisted and interpolated into container shell commands. Command trust, image trust, parser safety, and approval policy need fixtures. `src/app/api/custom-tools/route.ts:12-42`, `src/lib/server/executors.ts:2186-2244`. |
| Hash-chained audit trail | PARTIAL | Node completion chains use `prevHash`/`hash`, and a verification function exists. Run events use sequence numbers but are not hash-linked. Chain verification is not recalculated cryptographically across the run payload and artifact state. `src/lib/server/engine.ts:736-768,1172-1201`, `src/lib/server/db.ts:761-786`. |
| Evidence management | IMPLEMENTED BUT UNTESTED | Files, hashes, artifacts, and database records exist. Artifact and evidence integrity, deletion behavior, and audit-write fail-closed behavior are untested. `src/lib/server/http.ts:230-250`, `src/lib/server/db.ts:1186-1208`. |

### Source excerpts supporting charter-critical implementation

Docker construction:

```ts
const command = [
  "run", "--rm", "--pull=never", "--init", "-i",
  "--name", name,
  "--network", options.network ?? "none",
  "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
  "--pids-limit=128", "--memory=512m", "--memory-swap=512m",
  "--cpus=1", "--user=65534:65534",
  "--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=128m,mode=1777",
  "--workdir=/tmp", "--env=HOME=/tmp",
];
```

Source: `src/lib/server/toolrun.ts:42-65`.

Docker execution and error handling:

```ts
const result = await runHostProcess("docker", dockerArgs, {
  stdin: options.stdin,
  timeoutMs: options.timeoutMs,
  signal: options.signal,
});
if (result.error && result.error !== "Timed out" && result.error !== "Cancelled") {
  throw new Error(`Docker runtime unavailable: ${result.error}`);
}
```

Source: `src/lib/server/toolrun.ts:183-205`.

Scope guard:

```ts
check(target: string): ScopeDecision {
  const host = extractHost(target);
  if (!host) return { allowed: false, host, reason: "empty host" };
  const deniedBy = this.deny.find((p) => hostMatchesPattern(host, p));
  if (deniedBy) return { allowed: false, host, reason: `denied by ${deniedBy}` };
  if (this.allow.length === 0) {
    return { allowed: false, host, reason: "scope allowlist is empty" };
  }
  return ...;
}
```

Source: `src/lib/scope.ts:128-148`.

HITL gate:

```ts
const requiresApproval =
  definition.requiresApproval === true ||
  definition.risk === "exploit" ||
  node.data.nodeType === "hitl";
if (!requiresApproval) return "run";
```

Source: `src/lib/server/engine.ts:439-443`.

Finding states currently supported:

```ts
export type FindingState =
  | "verified"
  | "review"
  | "filtered"
  | "false_positive";
```

Source: `src/lib/types.ts:219`; also `src/lib/server/db.ts:145`.

This is a **Charter conflict** for finding lifecycle: `inconclusive` is a required conceptual state but absent from the persisted model.

---

## 4. Security Evaluation

### Summary

| Area | Risk level | Confirmed issue or conclusion |
|---|---|---|
| Host execution fallback | MEDIUM/HIGH | No alternate host-binary tool fallback was found, but Docker absence currently produces a failure; the app still executes Docker CLI as a host-side process and lacks preflight. Potential risk, unverified. |
| Container isolation | PARTIAL | Container flags are restrictive, but runtime behavior is untested and Docker is absent. |
| Docker daemon trust | HIGH potential | The web process invokes Docker CLI, so Docker daemon trust and host privileges are critical. No dedicated daemon hardening or socket isolation is documented in source. |
| Network scope | MEDIUM/HIGH | Application checks exist, but external network policy and DNS/Docker behavior are unverified. |
| Approval enforcement | MEDIUM | Exploit and explicit approval nodes pause. Intrusive nodes do not universally require approval; only exploit and HITL are automatically gated. |
| Input validation | MEDIUM | Graph and API validation exist, but custom command, workflow import, regex, URL, and JSON handling need targeted negative tests. |
| Command execution safety | HIGH potential | Custom tools execute shell commands and arbitrary binary arguments through containerized Bash. Shell interpolation is quoted, but the trust model is unverified. |
| Filesystem boundaries | MEDIUM | Containers use read-only root and `/tmp` tmpfs. The host evidence directory is separate and no container bind mount is configured. |
| Secrets handling | MEDIUM | Secret values are masked in storage trimming and live API checks use bearer tokens. Full raw secret persistence, logs, and response preview remain possible in candidate/evidence objects. |
| Resource limits | PARTIAL | Container flags exist for memory, CPU, PID, timeout, and stream caps. Execution caps need runtime testing. |
| Fail-closed behavior | NOT VERIFIED | Docker errors throw, but `/api/stats` can return 500 and no run-level Docker preflight prevents a run from starting. Network policy is validated by string but not runtime connectivity. |
| Audit integrity | PARTIAL | Node hashes and run event sequences exist. Run-event hashes, artifact hashes, and write-failure rollback are absent. |

### 4.1 Host execution fallback

**Potential risk:** Docker CLI absence or container startup failure could be mistaken for host fallback or allow tool availability checks to create inconsistent states.

**Confirmed behavior:**

- `runTool` calls `spawn("docker", dockerArgs)` only.
- On Docker process error, it throws `Docker runtime unavailable`.
- No source path directly spawns a target tool binary on the host.

Source: `src/lib/server/toolrun.ts:183-205`.

**Confirmed environment failure:** Docker is not on PATH. `/api/stats` returned HTTP 500 because `commandExists` invoked Docker and propagated `spawn docker ENOENT`.

Status: host fallback was not confirmed. The repository does fail on Docker-unavailable tool checks rather than executing the binary directly, but it lacks a global run preflight and has a degraded dashboard failure.

### 4.2 Container isolation

Container configuration:

- `--rm`
- `--init`
- `--network` explicit
- `--read-only`
- `--cap-drop=ALL`
- `--security-opt=no-new-privileges`
- PID 128
- Memory 512 MB
- CPU 1
- nonroot UID/GID `65534`
- `/tmp` tmpfs with `noexec,nosuid,nodev`
- workdir `/tmp`

Source: `src/lib/server/toolrun.ts:42-65`.

Docker runtime itself was unavailable, so isolation is **source-confirmed but runtime-unverified**.

### 4.3 Docker daemon trust boundary

The implementation does not expose Docker socket mounts, so no source evidence explicitly grants container access to the host Docker socket. However:

- The web server is privileged enough to invoke Docker CLI.
- The Docker daemon runs with host trust.
- Custom tool image selection is environment-controlled via `BOUNTYFLOW_TOOL_IMAGE`.
- No image digest pinning or signature verification exists.
- `--pull=never` requires a local image but does not establish image provenance.

This is a high-impact trust boundary requiring deployment controls.

### 4.4 Network scope enforcement

Application-level:

- Scope allow/deny patterns are canonicalized.
- Redirect targets are checked before HTTP requests.
- Unsupported protocols are rejected.

Source: `src/lib/scope.ts:99-148`, `src/lib/server/http.ts:110-153`.

Network-level:

- The run engine obtains a dedicated network for network-capable tools.
- Custom tools always receive `network: none`.
- `egressNetwork` rejects missing names and `bridge`, `host`, or `none`.

Source: `src/lib/server/engine.ts:690-708`, `src/lib/server/toolrun.ts:31-39`.

Unverified:

- Whether the configured network is actually allowlisted.
- Whether DNS rebinding or container DNS bypasses are possible.
- Whether Docker network policy is applied consistently before process startup.

### 4.5 Approval enforcement

Code automatically requires approval for:

- `definition.requiresApproval === true`
- `risk === "exploit"`
- node type `hitl`

Source: `src/lib/server/engine.ts:433-443`.

Missing charter-level enforcement:

- Intrusive risk is not automatically gated. It is skipped only by `passiveOnly`; a normal run can execute intrusive nodes without a node-specific approval record.
- SQLMap is `exploit` and `requiresApproval: true` (`src/lib/catalog.ts:909-923`).
- The approval API does not prove approver identity, role, or authorization in a cryptographically or persistently meaningful model.
- `approvals_json` is a mutable run field; no separate approval audit record or approver identity is modeled.

### 4.6 Input validation

Confirmed controls:

- Graph node/edge/cycle validation.
- Scope allowlist and target validation.
- Custom tool output port and regex requirement.
- Container environment variable-name validation.
- Container cwd restricted to `/tmp` or default.
- HTTP protocol limited to `http:` and `https:`.

Potential gaps:

- Custom graph JSON is not deeply schema-validated before persistence (`src/app/api/flows/route.ts:50-79`).
- Custom tool command is stored and executed as shell code.
- Regex values may be compiled and can trigger application-level resource concerns.
- Imported template/workflow trust is not separated from built-in nodes.

### 4.7 Command execution safety

Built-in tools use argument arrays in `spawn("docker", ...)`; shell quoting is used for custom commands.

Custom command:

```ts
const command = interpolateCommand(tool.command, ctx.params, inputsJson);
const result = await ctx.runShell(command, { stdin: inputsJson, ... });
```

Source: `src/lib/server/executors.ts:2186-2193`.

`interpolateCommand` shell-quotes params and input JSON:

```ts
.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g,
  (_match, key) => key in params ? shellQuote(params[key]) : "''")
```

Source: `src/lib/server/toolrun.ts:230-240`.

Potential concern: shell code supplied in `tool.command` is inherently trusted and arbitrary. It is not a shell allowlist. Container isolation does not make command intent safe.

### 4.8 Filesystem boundaries

- Evidence is created below `data/evidence/<safe-run>/<safe-node>/`.
- Run and node IDs/names are sanitized for filenames.
- Container root is read-only.
- `/tmp` is tmpfs and `noexec,nosuid,nodev`.
- No bind mount of the host evidence directory is used in Docker args.

Source: `src/lib/server/http.ts:230-250`, `src/lib/server/toolrun.ts:42-65`.

Potential risk: host SQLite and evidence directory are owned/managed by the web process and are not constrained from host command execution outside containers.

### 4.9 Secrets handling

- Secret values in node storage are masked using `maskSecret`.
- Secret scanner replaces matched values in body preview with masks.
- Live secret checks add bearer authorization to GitHub/OpenAI requests.
- Secret values may still exist in candidate/evidence objects before storage trimming.

Source: `src/lib/server/engine.ts:139-153`, `src/lib/server/executors.ts:847-924,1593-1668`, `src/lib/server/native.ts:174-178`.

No secret encryption-at-rest or explicit evidence secret vault was found. This is a potential risk, not proof of secret exposure.

### 4.10 Resource limits

Container limits exist for:

- memory
- swap
- CPU
- PID
- timeout
- streams
- loop concurrency/iterations

Source: `src/lib/server/toolrun.ts:42-65,64-78`, `src/lib/server/engine.ts:839-906`.

Unverified: whether all limits apply to every network tool/custom command and whether memory/swap/cpu settings work on the runtime.

### 4.11 Fail-closed behavior

Confirmed fail behavior:

- Empty scope allowlist rejects network runs.
- Target outside scope rejects run creation.
- Invalid graph rejects run creation.
- Docker runtime/unavailable container errors throw.
- Approval pauses or rejects.

Source: `src/app/api/flows/[id]/run/route.ts:25-64`, `src/lib/server/toolrun.ts:183-205`, `src/lib/server/engine.ts:433-525`.

Missing confirmed fail-closed behavior:

- No Docker preflight before workflow execution.
- `/api/stats` fails 500 rather than degrading gracefully with Docker unavailable.
- Audit write failure is not treated as a controlled run stop.
- Artifact/evidence write failure behavior is not tested; `saveEvidence` writes file first and database artifact second.
- Verification failure has no explicit engine-failure status.

### 4.12 Audit integrity

Node chain:

```ts
const prev = lastNodeHash(runId);
const hash = sha256(stableStringify({
  prev: prev ?? "GENESIS", runId, nodeId, nodeType,
  iteration, status, input, output,
  stdoutHash: sha256(stdout), stderrHash: sha256(stderr),
  exitCode, startedAt, finishedAt,
}));
```

Source: `src/lib/server/engine.ts:736-768`.

Chain verification:

```ts
const hashes = new Set(runs.map((run) => run.hash));
if (nodeRun.prevHash && !hashes.has(nodeRun.prevHash)) broken;
if (genesis > 1) broken;
```

Source: `src/lib/server/engine.ts:1172-1201`.

Limitations:

- Verification is reference-based, not cryptographic recomputation from stored payload.
- Run events are not included in node hashes.
- Approvals are not cryptographically linked to node/audit state.
- Artifact hashes are not linked into the chain.
- No signed audit root or external anchoring exists.
- Audit write errors do not stop execution.

---

## 5. Testing

### Available scripts

`package.json` defines:

- `npm run dev`
- `npm run build`
- `npm run start`
- `npm run lint`

It does not define `test`, `test:unit`, `test:integration`, or container/workflow test scripts.

No `*.test.*` or `*.spec.*` files were found under the repository.

### Lint

Command: `npm run lint`

Result: **PASS**

ESLint completed with no reported diagnostics.

### Type checking

Command: `npx tsc --noEmit`

Result: **PASS**

Strict TypeScript compilation completed with no reported diagnostics.

### Production build

Command: `npm run build`

Result: **PASS**

Next.js build compiled successfully and generated 18 static/dynamic route outputs. The route set includes API and UI routes.

### Unit tests

Result: **NOT AVAILABLE**

No test runner or test files were found.

### Integration tests

Partial local HTTP smoke tests were run against the development server:

- `GET /api/catalog`: HTTP 200
- `GET /api/flows`: HTTP 200
- `GET /api/runs`: HTTP 200
- `POST /api/flows/definitely-missing/run`: HTTP 404 with `Flow not found`
- `GET /api/stats`: HTTP 500

The `/api/stats` failure is confirmed:

```text
Error: Docker runtime unavailable: spawn docker ENOENT
at runTool (src/lib/server/toolrun.ts:200:11)
at async commandExists (src/lib/server/toolrun.ts:216:18)
at async stats/route.ts
```

Next.js selected port `3002` because port `3000` was occupied.

### Container isolation tests

**NOT RUN / NOT AVAILABLE**

Docker CLI and daemon are absent:

```text
Command 'docker' not found
```

Therefore no container image, read-only filesystem, network, privilege, resource, or cleanup test could be performed.

### Workflow execution tests

**NOT RUN**

No automated workflow fixtures or test runner exist. The source code contains persisted database runs, but no deterministic local workflow execution fixture was run.

### Testing summary

| Test | Result |
|---|---|
| Lint | PASS |
| Strict type check | PASS |
| Production build | PASS |
| Unit tests | NOT AVAILABLE |
| Integration test suite | NOT AVAILABLE |
| API smoke tests | PARTIAL: 3 successful route reads, 1 negative 404, 1 Docker-dependent 500 |
| Docker isolation | NOT RUN; Docker absent |
| Workflow execution | NOT RUN |
| Container network policy | NOT RUN |
| HITL lifecycle | NOT RUN |
| Golden verification dataset | NOT AVAILABLE |

---

## 6. Development Progress

### Completed

- Charter, security, architecture, threat, decision, gap, and progress documents created.
- Repository is clean and pushed to `main`.
- Next.js visual application builds successfully.
- React Flow workflow editor, node catalog, canvas, and run/finding views exist.
- Graph validation and typed port checks exist.
- SQLite persistence, versioned flows, node runs, run events, findings, and artifacts exist.
- Docker CLI container wrapper exists with several isolation flags.
- Scope Guard and HTTP redirect checks exist.
- HITL approval records, exploit gates, passive-only mode, and cancellation exist.
- Differential and soft-404 source logic exists.
- Scoring and evidence coverage structures exist.
- Custom tool CRUD and container shell execution exist.

### Changed since implementation baseline

The most recent committed runtime change was database data committed in `1985b3d`; the latest commit is documentation and governance only.

This snapshot is not evidence of a runtime feature regression. It does confirm that documentation was committed after source implementation and not a substitute for tests.

### Unfinished

- Docker preflight and fail-closed run initialization.
- Runtime network Scope Guard validation.
- Container isolation and cleanup fixtures.
- Intrusive-node approval policy.
- Full proxy sidecar.
- OOB callback collection.
- `inconclusive` finding state.
- Gold dataset/precision/recall/false-negative measurement.
- Audit event hash linking and write-failure policy.
- Evidence artifact integrity and provenance verification.
- Custom tool/image trust policy.
- Automated unit and integration test suite.

### Technical debt

1. No test framework or tests.
2. Mixed finding verification and confidence scoring.
3. `precision` metric is actually `verified / total`, not TP/(TP+FP).
4. `review` is used for inconclusive candidates but is not a first-class formal status.
5. Docker runtime is treated per tool but not preflighted for each run.
6. `/api/stats` depends on Docker status and can fail entirely if Docker is unavailable.
7. Run events and node hashes are not one cryptographic audit chain.
8. Artifact database registration occurs after evidence file creation; partial write can leave inconsistency.
9. Custom commands and imported workflows are highly trusted inputs.
10. Approval state has no approver identity or signature model.
11. SQLite is in-process and file-backed; concurrency and multi-instance deployment risks require review.
12. Database `runs.flow_id` and related flow relationships are not all enforced by foreign keys.
13. Data/evidence directories and SQLite WAL files are committed in repository history.

### Regression assessment

No runtime regression can be established without a baseline test suite.

Potential current regressions/issues:

- `/api/stats` becomes unavailable if Docker is absent.
- No new test suite was added by the latest documentation commit.
- Finding state model still lacks `inconclusive`.
- Docker cannot execute in the local environment, so the core execution foundation is not operational here.

### Charter deviation

Confirmed or direct deviations:

- **Ephemeral container execution:** container wrapper exists, but Docker runtime and network isolation are unverified.
- **Fail-closed:** Docker absence throws for tool checks, but no whole-run preflight or audit/evidence fail-closed transaction exists.
- **HITL:** exploit approval exists, but intrusive execution is not consistently approval-gated.
- **Finding status:** `inconclusive` is absent.
- **Audit trail:** partial hash chain exists, but run lifecycle events are not hash-linked and audit writes do not stop execution.
- **Verification:** confidence scoring is not empirical verification.
- **No false-positive claim:** repository currently makes no empirical zero-FP claim, which is aligned.
- **No mandatory LLM:** no mandatory AI dependency was found, which is aligned.

---

## 7. Independent Reviewer Priorities

1. Add Docker preflight and a run-level fail-closed state before any container or network node executes.
2. Add positive and negative network isolation fixtures with a controlled Docker daemon/network.
3. Add `inconclusive` and preserve `raw`, `candidate`, `review`, `verified`, `filtered`, and `false_positive` distinctions.
4. Replace the mislabeled verified/total precision metric with TP/FP/UP/FN measurements and recall/coverage/verification-rate calculations.
5. Gate every intrusive/exploit action explicitly by human approval, not only `exploit` and named HITL nodes.
6. Integrate run-event, node-run, evidence, finding, and approval hashes into a replayable integrity chain.
7. Make audit or evidence write failure stop the run.
8. Add unit tests for graph, scope, redirects, evidence coverage, scoring, and custom parser logic.
9. Add integration tests for pause/resume/rejection, Docker unavailable, network deny, container cleanup, timeout, cancellation, and evidence write failure.
10. Add golden datasets for soft-404, differential, verification, and per-signal precision/recall.

## Final Test and Evidence Statement

The buildable UI and source architecture are confirmed. The core container and verification contracts are not fully confirmed operationally.

No secret, API key, token, credential, or target-specific data was included in this snapshot.
