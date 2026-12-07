# BountyFlow Architecture — Actual and Target

## Actual baseline

- Frontend and API: Next.js 16 App Router
- Visual editor: React Flow
- Persistence: SQLite through `node:sqlite`
- Execution engine: in-process TypeScript DAG engine
- Tool execution: Docker CLI invoked by a Node child process
- HTTP: Node fetch with application-level scope checks
- Audit-like records: SQLite node runs and run events
- Evidence: files under `data/evidence/<run-id>/`
- Verification: local deterministic executors and evidence coverage

## Actual execution flow

1. A flow version and run are created in SQLite.
2. The graph is validated for nodes, ports, cycles, Target Input, and Scope Guard requirements.
3. The engine computes a DAG-ready node set and executes nodes concurrently.
4. Network tools run through Docker with a dedicated network supplied by environment configuration.
5. HTTP helpers perform application-level scope checks and redirect checks.
6. Nodes emit candidates and findings; scoring and verifier nodes can classify or filter them.
7. Node runs, events, findings, artifacts, and graph hashes are persisted.

## Target contracts

- Container-first execution for every tool and custom command
- Fail-closed Docker and network policy initialization
- Network Scope Guard enforced by the container and application layers
- Mandatory approval for exploit/intrusive execution
- Lifecycle audit events, not only final-run events
- Hash-chain integrity for runs and artifacts
- Deterministic evidence and golden-dataset verification
- Tool-agnostic custom node lifecycle
- Reproducible graph versions and run checkpoints

## Runtime boundaries

The web process currently has direct access to the application database and evidence directory. Docker executions use the Docker CLI through the host. This is a high-trust boundary and must not be treated as a sandbox by default.

## Architecture decision summary

Do not replace Next.js or SQLite merely for naming alignment. Evolve the in-process implementation only when measured reliability, concurrency, isolation, or persistence needs justify a runtime or database change.
