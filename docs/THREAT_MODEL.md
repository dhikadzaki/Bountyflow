# BountyFlow Threat Model

## Assets

- Authorized target scope
- Finding integrity and evidence
- Run and node audit records
- SQLite database and evidence directory
- Docker daemon and host resources
- Custom images and tool processes
- Imported workflow configuration

## Untrusted inputs

- Third-party and custom tools
- Custom Docker images
- Scanner output and target responses
- Imported workflow JSON and templates
- Evidence and artifact files
- Custom-node commands and parser output
- HTTP redirects, headers, bodies, and callbacks

## Trust boundaries

1. API input to workflow/run creation
2. Workflow graph to execution engine
3. Host process to Docker daemon
4. Container to configured network
5. Container to host filesystem and Docker socket
6. HTTP client to target and redirect destination
7. Verification output to finding state
8. Evidence file to reports and UI

## Required security controls

- Stop Docker execution if daemon, image, or network policy is unavailable
- Use dedicated networks and explicit egress policy
- Drop privileges and capabilities; avoid Docker socket exposure
- Read-only containers with bounded temporary storage
- Resource, timeout, PID, process, and stream limits
- Scope validation before and after redirects
- Reject invalid scope, malformed hosts, and ambiguous CIDRs
- Human approval before exploit and intrusive actions
- Deterministic verification rather than confidence-only promotion
- Hash evidence and retain provenance
- Make audit write failures fail closed

## Key threats

- Container escape or host damage from privileged/custom images
- Docker daemon compromise
- DNS rebinding and redirect escape
- Scope allowlist bypass
- Malicious output injecting UI/API data
- Evidence substitution or deletion
- Hash-chain gaps after crash or database rollback
- Silent host fallback
- Replay or modification of approval decisions
- False-positive promotion by score threshold alone

## Validation strategy

Use local fixtures for Docker failure, network denial, scope redirects, approval pause/resume/rejection, evidence coverage, and audit interruption. Never validate by scanning external targets.
