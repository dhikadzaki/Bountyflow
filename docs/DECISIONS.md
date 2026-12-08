# Architectural Decisions

## D-001: Preserve Next.js for the recovery phase

Status: Accepted

Keep Next.js 16, React 19, React Flow, and in-process APIs unless evidence shows that the web stack prevents the required contracts. FastAPI and Celery are options for later scale/operational needs, not an immediate rewrite requirement.

## D-002: Preserve SQLite for baseline recovery

Status: Accepted with caveat

SQLite is sufficient for a recovery baseline and local workflow. PostgreSQL is a future scaling decision. Hash integrity and audit failure behavior must be implemented independently of database choice.

## D-003: Docker is mandatory, not optional

Status: Accepted

Tool and custom-command execution must fail closed without an available and correctly configured container runtime. No implementation change may introduce direct host tool fallback.

## D-004: Default runtime network denies external egress

Status: Implemented and tested for deny-external mode

The runtime requires `BOUNTYFLOW_EGRESS_NETWORK`, rejects `bridge`, `host`, and `none`, and verifies that the selected Docker network is internal and labeled `org.bountyflow.policy=deny-external`. A controlled integration fixture proved internal connectivity and external denial. External bounty targets remain blocked until a target-specific gateway policy is implemented.

## D-005: No mandatory AI dependency

Status: Accepted

Core workflow, scope, execution, verification, and audit behavior must remain deterministic without AI or LLM credentials.

## D-006: Charter supersedes feature claims

Status: Accepted

UI presence or a database record is not operational completion. Features require controlled tests for normal and failure behavior.

## D-007: Host networking is build-only

Status: Accepted with constraint

The digest-pinned tool image may use host networking during its controlled package-install build because this workstation's DNS is provided by Tailscale and Docker bridge outbound is blocked. Tool and custom-command runtime containers must never use host networking.

## D-008: External egress goes through a per-run authenticated gateway

Status: Implemented and tested for `example.com`

Runtime containers stay on the internal `bountyflow-isolated` network. The host runs a per-run authenticated HTTP/CONNECT proxy bound to the network gateway; it enforces the run scope, an allowed-port set, and a public-address DNS policy. A pre-run probe fails closed if the container cannot reach the gateway. Proxy-aware tools receive an explicit proxy flag when environment variables are ignored.

The host firewall must allow the isolated subnet to the proxy port range. This rule must be persisted in `/etc/nftables.conf`; if it is missing, runs abort with an explicit gateway-unreachable error rather than degrading to bridge/host networking.

DNS resolution happens on the host. An optional HTTPS-only DNS-over-HTTPS endpoint (`BOUNTYFLOW_EGRESS_DOH_URL`) may be configured because this workstation's plain DNS is unreliable; its answers are subject to the same public-address enforcement. Container DNS remains disabled.

Web dashboard/API requests use the host network stack and are not routed through this gateway; only workflow container egress is governed by it.
