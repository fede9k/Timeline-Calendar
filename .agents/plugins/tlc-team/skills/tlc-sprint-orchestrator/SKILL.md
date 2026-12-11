---
name: tlc-sprint-orchestrator
description: >-
  Orchestrate multi-agent feature sprints and ADR implementations across the 5 Timeline-Calendar
  roles (tlc-sys-arch, tlc-nle-runtime, tlc-ergonomics-reg, tlc-sec-license, tlc-devops) with
  mandatory Golden Solver parity and veto sign-offs. Use when building new features or milestones.
---

# Timeline-Calendar Multi-Agent Sprint Protocol

Follow this deterministic 5-stage pipeline whenever implementing a new milestone, ADR, or user feature:

## Stage 1: Contract & Golden Vector Definition
1. Read `AGENTS.md`, `docs/MASTER_PROMPT.md`, and the relevant `docs/adr/ADR-*.md`.
2. If magnetic timeline physics or state transitions are affected, update `specs/magnetic-solver-cases.json` **first** before writing implementation code.
3. Invoke `tlc-ergonomics-reg` (`invoke_subagent`) to review the proposed UX/data contract for spatial clarity & cognitive ergonomics (`[ERGONOMICS]`), NLE design craft & WCAG contrast (`[UX-CRAFT]`), and EU MDR 2017/745 Non-SaMD compliance (`[SCOPE-REG]`). Resolve any `VETOED` finding before Stage 2.

## Stage 2: Parallel Core Implementation
Invoke in parallel (when decoupled by `specs/` or API contract):
- `tlc-sys-arch` for `backend/` (Go 1.27 domain, ports, `pgx` RLS repositories, migrations, HTTP endpoints).
- `tlc-nle-runtime` for `web/` (TypeScript strict solver, 60fps Canvas 2D renderer, `PLANNING`/`EXECUTING` UI).

## Stage 3: Security, Privacy & Commercial License Gate
Invoke `tlc-sec-license` to audit:
- `AES-256-GCM` + canonical `AAD` coverage on all new PII columns/payloads.
- PostgreSQL 17 `FORCE ROW LEVEL SECURITY` + `tlc_app_runtime` (`NOBYPASSRLS`) isolation tests.
- Lockfile dependencies (`go.mod`, `web/package-lock.json`) against the permissive commercial license allowlist.

## Stage 4: Cognitive Ergonomics & Non-SaMD Final Veto Check
Invoke `tlc-ergonomics-reg` on the completed diff to confirm zero clinical/diagnostic lexicon drift and zero punitive UX regressions.

## Stage 5: DevOps Verification Gate
Run `python dev.py fmt-check` and `python dev.py check` (or delegate CI/container updates to `tlc-devops`). Never mark a milestone complete unless `python dev.py check` exits with code `0` and zero warnings.
