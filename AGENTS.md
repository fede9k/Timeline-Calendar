# Timeline-Calendar — Project Architecture & Engineering Invariants

## 1. Domain & Product Positioning (Strict Non-SaMD)
Timeline-Calendar is a commercial cloud-agnostic calendar system combining a canonical **IETF RFC 5545** engine with a **1D Magnetic Timeline** (Final Cut Pro X paradigm) designed for visual cognitive ergonomics.
- **EU MDR 2017/745 (MDCG 2019-11 / 2025-4) Non-SaMD Invariant**: Source code identifiers, SQL schemas, API contracts, telemetry, and UI copy MUST NEVER contain clinical, diagnostic, medical, or therapeutic terminology (`adhd`, `symptom`, `therapy`, `therapeutic`, `diagnosis`, `diagnostic`, `clinical`, `disorder`, `patient`, `treatment`, `medication`). Enforced mechanically by `python dev.py lint`.

## 2. Verified Toolchains & Mandatory Quality-Gate Commands
All checks run identically on Windows developer hosts, Antigravity `Stop` hooks, Git pre-commit hooks, and Linux Gitea Actions via `dev.py` (Python 3 stdlib):
- `python dev.py fmt` — Auto-format Go (`gofmt`) and Web TypeScript/JSON/CSS (`prettier`).
- `python dev.py fmt-check` — Read-only formatting verification.
- `python dev.py lint` — Executes all static gates: hexagonal boundary checks, permissive license allowlist, EU MDR Non-SaMD lexicon scan, `go vet` / `golangci-lint`, `eslint --max-warnings 0`, and `tsc --noEmit`.
- `python dev.py test` — Executes Go tests (`go test`) and Web tests (`vitest`), including the cross-language Golden Solver Parity Suite (`specs/magnetic-solver-cases.json`), AEAD+AAD crypto tests, and PostgreSQL `RLS` tests.
- `python dev.py build` — Zero-warning static build of `backend/bin/tlc-api` and `web/dist`.
- `python dev.py check` — Full mandatory pre-commit/CI gate (`lint` + `test` + `build`).
- `python dev.py install-hooks` — Installs `.git/hooks/pre-commit`.

## 3. Hexagonal Layer Map & Forbidden Dependencies
- `backend/internal/domain/**` (Go 1.27): Pure deterministic 1D Magnetic Layout Solver and RFC 5545 domain classification. **ZERO imports** from `internal/adapters`, `net/http`, `database/sql`, `os/exec`, or `github.com/jackc/pgx`.
- `backend/internal/ports/**`: Narrow interfaces owned by the core (`EnvelopeCipher`, `TimelineRepository`, `ICSFeedImporter`, `SyncOutbox`).
- `backend/internal/adapters/**`: Concrete implementations (`crypto`, `postgres`, `httpapi`).
- `backend/cmd/tlc-api/`: Composition root and graceful process lifecycle only.
- `web/src/domain/**` (TypeScript strict): Pure 1D Magnetic Layout Solver and `PLANNING`/`EXECUTING` session FSM. **ZERO imports** from `react`, `react-dom`, `../adapters`, `../app`, DOM globals, or network I/O.
- `web/src/adapters/canvas/**`: High-DPI HTML5 Canvas 2D proportional timeline renderer (`< 2 ms` frame budget, integer epoch-minute math).
- `web/src/app/**`: React UI shell and composition wiring.
- **Cross-Language Solver Parity**: Any change to magnetic layout physics MUST update `specs/magnetic-solver-cases.json` first and pass identically in both `backend/internal/domain/solver` and `web/src/domain/solver.ts`.

## 4. Security, Privacy (GDPR) & PostgreSQL Dual-Layer Invariants
- **Dual-Layer State**: Layer A (`rfc5545_items`) stores canonical RFC 5545 attributes; Layer B (`magnetic_storyline_nodes`, `anchor_transition_buffers`) stores flexible storyline intent. Never overwrite `target_duration_min` when materializing `dtstart_utc`/`dtend_utc`.
- **Hard-Locked Anchor Policy**: Backend domain logic MUST reject automatic ripple mutations on any `VEVENT` with external `ATTENDEE` (`has_external_attendees = true`) or `source_readonly = true`.
- **PostgreSQL 17 Row-Level Security (`RLS`)**: Schema migrations run under `tlc_migrator`; application traffic runs under `tlc_app_runtime` (`NOBYPASSRLS`) with `FORCE ROW LEVEL SECURITY` and transactional `set_config('app.current_tenant_id', tenantID, true)`.
- **Envelope Encryption (`AES-256-GCM` + `AAD`)**: Sensitive PII payloads (`title`, `description`, `location`, `first_frame_trigger`, `attendees`, `raw_ics`) MUST be encrypted with per-tenant wrapped DEKs, unique 96-bit CSPRNG nonces, and canonical `AAD` (`tenant_id:table:record_id:v<scheme>`). Tenant erasure executes relational deletion plus DEK **Crypto-Shredding**.

## 5. Strict Commercial License Policy
Allowed SPDX licenses across Go and npm dependency trees: `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `Unlicense`, `CC0-1.0`, `BlueOak-1.0.0`, `Python-2.0`, `PostgreSQL`. All copyleft or source-available restrictive licenses (`GPL*`, `AGPL*`, `LGPL*`, `SSPL*`, `BSL*`/`BUSL*`, `EUPL*`, `CC-BY-NC*`) are strictly forbidden.

## 6. Reference Documentation (Read On-Demand)
- Unified Team & Product Master Prompt: `docs/MASTER_PROMPT.md`
- System Architecture & Threat Model: `docs/ARCHITECTURE.md`
- Architecture Decision Records: `docs/adr/ADR-01-magnetic-layout-solver.md` through `docs/adr/ADR-05-mvp-scope-nonsamd.md`
- Golden Solver Test Vectors: `specs/magnetic-solver-cases.json`
