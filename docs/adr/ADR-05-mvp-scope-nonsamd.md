# ADR-05: Surgical Phase 1 MVP Scope, Behavioral Metrics & EU MDR 2017/745 Non-SaMD Guardrails

- **Status**: Accepted
- **Owners**: `[SCOPE-REG]`, `[APPSEC-LIC]`, `[DEVOPS-QA]`

## Context
Scope creep (premature OAuth CASA verification, multi-user resource scheduling, complex E2EE key sharing) and accidental clinical/medical framing under EU MDR 2017/745 (MDCG 2019-11 & MDCG 2025-4) are the primary existential risks to rapid commercial validation.

## Decision
1. **Phase 1 In-Scope (MVP)**:
   - Dual-Layer PostgreSQL 17 engine with `FORCE ROW LEVEL SECURITY` and `AES-256-GCM`+`AAD` Envelope Encryption.
   - Deterministic 1D Magnetic Layout Solver (`Go 1.27` + `TypeScript` Golden Parity).
   - Proportional HTML5 Canvas 2D timeline, J/L Transition Buffers, Media Pool, Non-Punitive End-of-Day Overflow, and `PLANNING` <-> `EXECUTING` FSM (`First Frame`, `+15m`, `Complete Early`, `Micro-Slice 5m`).
   - Read-only `.ics` import / `webcal://` feed adapter with Zero-Tagging classification.
2. **Explicitly Deferred to Phase 2**:
   - Bi-directional Google Calendar OAuth2 (requires CASA security audit) and two-way CalDAV write-back.
   - Client-side WebCrypto E2EE Vault UI (DB schema column `encryption_scheme` is already provisioned in Migration `0001`).
   - Multi-person B2B resource/room tracks.
3. **Mechanical EU MDR Non-SaMD Enforcement**:
   - `python dev.py lint` runs `assert_non_samd_lexicon()` across `backend/`, `web/src/`, and `backend/migrations/`, failing CI on any clinical/diagnostic/therapeutic identifier or string.
   - Product success is evaluated exclusively via non-clinical UX interaction metrics: daily morning timeline assembly time (`< 90s` target), `PLANNING -> EXECUTING` conversion ratio, and 14/30-day workspace retention.
