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

## D-004: Network policy uses an external dedicated network

Status: Implemented, unverified

The current implementation requires `BOUNTYFLOW_EGRESS_NETWORK` and rejects `bridge`, `host`, and `none`. External policy correctness is still a runtime concern and must be tested.

## D-005: No mandatory AI dependency

Status: Accepted

Core workflow, scope, execution, verification, and audit behavior must remain deterministic without AI or LLM credentials.

## D-006: Charter supersedes feature claims

Status: Accepted

UI presence or a database record is not operational completion. Features require controlled tests for normal and failure behavior.
