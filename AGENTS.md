<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## BountyFlow Engineering Directive

The Project Charter is the authoritative source of product intent. Read `PROJECT_CHARTER.md` first, then `docs/PROGRESS.md`, and the relevant architecture/threat/decision document for the task.

### Core contracts

- Preserve visual typed workflow orchestration.
- Preserve ephemeral container execution and never add silent host fallback.
- Enforce application and network scope fail-closed.
- Require human approval before exploit or intrusive execution.
- Separate raw signals, candidates, review, inconclusive, verified, filtered, and false-positive states.
- Preserve deterministic verification and evidence provenance.
- Preserve lifecycle auditability and hash integrity.
- Do not make LLM or AI access mandatory for core execution.

### Development rules

- Inspect before changing and classify capabilities as implemented/tested, implemented/unverified, partial, UI-only, missing, or contradictory.
- Do not treat a type, UI control, configuration value, or database row as operational proof.
- Use controlled local fixtures for Docker, scope, network, approval, evidence, and audit behavior.
- Never fabricate test results or security findings.
- Never claim zero false positives or verified findings without empirical evidence.
- Preserve data compatibility and avoid stack rewrites without measured justification.
- Prioritize architectural contract violations over cosmetic improvements.
- Update `docs/PROGRESS.md` after a development session with objective, files, findings, changes, tests, risks, and next task.

### Definition of done

A capability is complete only when its functionality, security boundaries, failure behavior, and relevant tests are verified.
