# Security Policy

## Authorized use

BountyFlow is for authorized security research and bug bounty scope only. Do not use it to target systems without explicit authorization.

## Non-negotiable behavior

- Docker is required for tool execution; do not silently fall back to host binaries.
- Network execution requires an explicit scoped allowlist and dedicated egress network.
- Exploit and intrusive actions require human approval.
- Scope violations must be rejected and logged.
- Unverified candidates must not be promoted to verified findings.
- Audit or evidence integrity failures must stop execution in a controlled manner.

## Reporting vulnerabilities

Do not open an uncoordinated public issue for a vulnerability that could expose another user's data or infrastructure. Report repository security issues privately to the project owner with reproduction details and impact.

## Trust boundaries

Custom tools, Docker images, workflows, tool output, target responses, evidence files, and HTTP responses are untrusted. Docker daemon access and container escape risk must be included in deployment threat assessments.
