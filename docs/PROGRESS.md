# Progress

## Current objective

Target-scoped external egress through a verified per-run gateway, with the deny-external network boundary preserved.

## Session baseline

- Review baseline: commit `4463cb4` on 2026-12-07.
- Authority reviewed: `PROJECT_CHARTER.md`, architecture, threat model, and baseline gap analysis.
- Docker Engine `28.5.2+dfsg4` is installed, enabled, and available to the application user.
- Tool image: `sha256:9bd1fb6a332e6d845271a74496d62314ef38fe59390b7ca76629fccbc2ac500c`.
- Runtime network: `bountyflow-isolated`, an internal bridge labeled `org.bountyflow.policy=deny-external`.

## Completed

- Added generated runtime data, evidence, environment files, build output, and test output to `.gitignore`.
- Staged tracked `data/app.db*` and `data/evidence/` artifacts for removal from Git without deleting the local copies.
- Created local backups before staging removal:
  - `/tmp/opencode/bountyflow-app-20261207.db`
  - `/tmp/opencode/bountyflow-evidence-20261207.tar.gz`
- Added a fail-closed Docker preflight before run creation for workflows requiring container execution.
- Added Docker daemon, local image, dedicated network, and hardened startup checks with no host-tool fallback.
- Added baseline container restrictions: read-only root filesystem, non-root user, dropped capabilities, no-new-privileges, CPU/memory/PID limits, and timeout cleanup.
- Kept the dashboard and inspection APIs available when Docker is absent; runtime degradation is reported explicitly.
- Added strict bounded parsing for run configuration.
- Added fail-closed evidence registration cleanup and SHA-256 artifact metadata.
- Added deterministic node-completion content hashes and propagated audit persistence failures.
- Added explicit approval rejection behavior that skips the gate and cancels the run.
- Added controlled defensive tests for invalid graphs, cycles, empty/denied scope, invalid runtime configuration, Docker unavailability, network configuration, hardened Docker arguments, approval rejection, evidence failure, and audit failure/tampering.
- Added `Dockerfile.tools` with a digest-pinned Kali base and the primary scanner binaries used by built-in nodes.
- Configured local runtime values in ignored `.env.local`; the application uses an immutable local image ID.
- Tightened network preflight to reject a named network unless Docker reports `Internal=true` and the deny-external policy label.
- Added a real Docker integration fixture covering allowed internal access, denied external access, timeout cleanup, and tool discovery.
- Fixed tool discovery dropping the first requested binary, which incorrectly reported `subfinder` unavailable.
- Added a per-run authenticated egress gateway bound to the isolated network gateway. It enforces the run scope, allowed destination ports, and a public-address policy, and supports HTTP forwarding and CONNECT tunnels.
- Added configurable proxy listener ports (`BOUNTYFLOW_EGRESS_PROXY_PORTS`, defaults `18789-18792`) with bounded validation and `EADDRINUSE` retry.
- Added a fail-closed gateway reachability probe before any network run; a run aborts with an explicit host-firewall error if the container cannot reach the proxy.
- Added explicit proxy flag injection for built-in tools that ignore proxy environment variables; proxy credentials are added after command logging so they are not written to run events.
- Added an optional DNS-over-HTTPS resolver for the gateway (`BOUNTYFLOW_EGRESS_DOH_URL`, HTTPS only) with bounded timeout, A/AAAA parsing, and the same public-address enforcement.
- Persisted and verified the host firewall prerequisite: `ip saddr 172.18.0.0/16 tcp dport 18789-18792 accept` above the `guard_filter` input drop rule.
- Fixed the audit chain so stored `started_at`/`finished_at` match the values hashed at persistence; added a database-backed chain verification test.
- Verified the full engine path end to end against `example.com` (controlled test domain): gateway ready, `httpx` returned `200`, gateway stopped, audit chain valid.

## Verification

- `npm test`: passed, 33 tests (31 pass); the 2 Docker integration tests are skipped unless explicitly enabled.
- Docker integration tests: passed, 2 tests with `BOUNTYFLOW_DOCKER_INTEGRATION=1`; covers deny-external behavior, timeout cleanup, and gateway authentication/scope enforcement against a controlled fixture.
- Engine E2E: `start → target-input → scope-guard → httpx → output` for `example.com` completed; `httpx` returned `200` with title `Example Domain`; gateway ready and stopped events present; audit chain `valid: true` with 5 checked records.
- `npm run lint`: passed.
- `npx tsc --noEmit`: passed.
- `npm run build`: passed; all known routes compiled with Next.js 16.5.0.
- Dashboard smoke test: `GET /` returned `200`.
- Runtime smoke test: `GET /api/stats` returned `200` with `runtime.available: true`, Docker server version, immutable image ID, and configured network.
- Hardened container reached the controlled fixture on `bountyflow-isolated`.
- The same hardened profile could not reach `1.1.1.1:80` and returned `Network is unreachable`.
- A forced tool timeout removed the daemon-side container; no unexpected `bountyflow-*` containers remained.
- Primary image binaries verified: `subfinder`, `amass`, `dnsx`, `httpx`, `katana`, `gau`, `paramspider`, `nuclei`, `ffuf`, `gobuster`, `nmap`, and `sqlmap`.

## Confirmed findings

- Editing and inspection remain available without Docker while container-requiring execution is denied.
- The runtime has no silent fallback to host-installed scanner binaries.
- Negative Docker availability and startup behavior is covered by tests and an API smoke test.
- Positive ephemeral execution, internal target access, deny-external behavior, and timeout cleanup are covered by a real Docker integration test.
- Runtime preflight no longer treats an arbitrary named bridge as an egress policy.
- Evidence registration failure removes the orphan file and propagates the error in the controlled adapter test.
- Node-completion audit write failure propagates, and content changes produce a different deterministic hash.
- Persisted node-completion hashes now verify against the stored timestamps; the previous mismatch made every chain invalid.
- External proxy egress is fail-closed: unauthenticated requests get `407`, out-of-scope hosts and ports are denied, and DNS results must be public.
- Tools that resolve names only inside the container (for example amass) still fail closed because container DNS is intentionally unavailable; proxy-aware tools receive an explicit proxy flag.
- Proxy credentials are random per run and excluded from run events, but remain visible in the ephemeral container command line and `docker inspect` while the run is active.
- Host DNS on this workstation currently fails for plain UDP/TCP 53; the optional DoH resolver restored external name resolution for the gateway. Container DNS remains disabled.
- Runtime database and evidence artifacts had been committed previously and remain present in Git history even after current-tree untracking.
- `inconclusive` is not currently a first-class finding state.

## Blockers and risks

- The gateway depends on a host firewall rule that is subnet- and port-coupled (`172.18.0.0/16`, `18789-18792`). Recreating the network with a different subnet or changing proxy ports requires updating `/etc/nftables.conf`.
- External access has been verified only against `example.com`; no authorized bounty target has been tested. Tool-specific proxy handling is empirically verified for `httpx`; the remaining flag mappings are help-verified only.
- The image is locally reproducible from a digest-pinned base, but package repositories are rolling; a lockfile/SBOM and signed image provenance are still missing.
- Docker image build used host networking only for the controlled package-install build step because host DNS is managed by Tailscale and Docker bridge outbound is blocked. Runtime containers never use host networking.
- Audit hashes cover persisted node completions, not one unified chain for every lifecycle event.
- Verification precision and recall still lack a controlled golden dataset.
- Historical runtime artifacts may contain sensitive target or evidence data. Removing them from prior commits requires an owner-approved history rewrite and coordinated credential review/rotation.
- Local backups contain sensitive runtime data and should be retained only as long as operationally required.

## Next recommended task

Run one explicitly authorized external target workflow within its program scope and validate per-tool proxy behavior (nuclei, ffuf, gobuster, sqlmap) plus redirect enforcement. Keep `bountyflow-isolated` as the default fail-closed network and do not enable unrestricted bridge/host networking for bounty runs.
