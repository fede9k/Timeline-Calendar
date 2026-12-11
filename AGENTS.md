# Timeline-Calendar — Project Architecture & Engineering Invariants

## 1. Domain & Product Positioning (Strict Non-SaMD)
Timeline-Calendar is a commercial cloud-agnostic calendar system combining a canonical **IETF RFC 5545** engine with a **Full-Viewport Horizontal Multi-Track NLE Timeline** (Google Calendar fixed-time multi-calendar events on a Final Cut Pro X horizontal timeline with sub-lane overlap stacking, `[` `]` edge trimming, `Blade [B]` splitting, panoramic navigator, and Inspector).
- **EU MDR 2017/745 (MDCG 2019-11 / 2025-4) Non-SaMD Invariant**: Source code identifiers, SQL schemas, API contracts, telemetry, and UI copy MUST NEVER contain clinical, diagnostic, medical, or therapeutic terminology (`adhd`, `symptom`, `therapy`, `therapeutic`, `diagnosis`, `diagnostic`, `clinical`, `disorder`, `patient`, `treatment`, `medication`). Enforced mechanically by `python dev.py lint`.

## 2. Verified Toolchains & Mandatory Quality-Gate Commands
All checks run identically on Windows developer hosts, Antigravity `Stop` hooks, Git pre-commit hooks, and Linux CI (GitHub Actions & Gitea Actions) via `dev.py` (Python 3 stdlib):
- `python dev.py fmt` — Auto-format Go (`gofmt`) and Web TypeScript/JSON/CSS (`prettier`).
- `python dev.py fmt-check` — Read-only formatting verification.
- `python dev.py lint` — Executes all static gates: hexagonal boundary checks, permissive license allowlist, EU MDR Non-SaMD lexicon scan, `go vet` / `golangci-lint`, `eslint --max-warnings 0`, and `tsc --noEmit`.
- `python dev.py test` — Executes Go tests (`go test`) and Web tests (`vitest`), including the cross-language Golden Suites (`specs/track-lane-packing-cases.json` and `specs/magnetic-solver-cases.json`), AEAD+AAD crypto tests, and PostgreSQL `RLS` tests.
- `python dev.py build` — Zero-warning static build of `backend/bin/tlc-api` and `web/dist`.
- `python dev.py check` — Full mandatory pre-commit/CI gate (`lint` + `test` + `build`).
- `python dev.py install-hooks` — Installs `.git/hooks/pre-commit`.

## 3. Hexagonal Layer Map & Forbidden Dependencies
- `backend/internal/domain/**` (Go 1.27): Pure deterministic Multi-Track Sub-Lane Packer (`tracklayout`), layout solver, and RFC 5545 domain models. **ZERO imports** from `internal/adapters`, `net/http`, `database/sql`, `os/exec`, or `github.com/jackc/pgx`.
- `backend/internal/ports/**`: Narrow interfaces owned by the core (`EnvelopeCipher`, `CalendarStore`, `WorkspaceStore`, `ICSFeedImporter`, `SyncOutbox`).
- `backend/internal/adapters/**`: Concrete implementations (`crypto`, `calendarstore`, `postgres`, `ics`, `httpapi`).
- `backend/cmd/tlc-api/`: Composition root and graceful process lifecycle only.
- `web/src/domain/**` (TypeScript strict): Pure civil wall-clock epoch-minute engine (`civilTime.ts`), multi-track sub-lane layout & edge-snapper (`trackLayout.ts`), RFC 5545 `.ics` serializer/parser (`calendarIcs.ts`), and undoable calendar state machine (`calendarSession.ts`). **ZERO imports** from `react`, `react-dom`, `../adapters`, `../app`, DOM globals, or network I/O.
- `web/src/adapters/canvas/**`: Full-viewport High-DPI HTML5 Canvas 2D multi-track horizontal calendar & panoramic navigator renderer (`HorizontalCalendarCanvas.ts`).
- `web/src/app/**`: Full-screen NLE React UI shell (toolbar, synchronized left calendar track headers, right FCPX Event Inspector).
- **Cross-Language Layout Parity**: Any change to multi-track sub-lane overlap packing MUST update `specs/track-lane-packing-cases.json` first and pass identically in both `backend/internal/domain/tracklayout` and `web/src/domain/trackLayout.ts`.

## 4. Security, Privacy (GDPR) & PostgreSQL Invariants
- **Fixed-Time Multi-Track Calendar Fidelity**: Events keep their exact user-assigned start/end timestamps (`100% Google Calendar` time semantics without unwanted automatic ripple displacement of unrelated events); overlapping events on the same calendar track stack onto deterministic sub-lanes.
- **PostgreSQL 17 Row-Level Security (`RLS`)**: Schema migrations (`0001`, `0002_calendar_tracks_and_events_rls.sql`) run under `tlc_migrator`; application traffic runs under `tlc_app_runtime` (`NOBYPASSRLS`) with `FORCE ROW LEVEL SECURITY` and transactional `set_config('app.current_tenant_id', tenantID, true)`.
- **Envelope Encryption (`AES-256-GCM` + `AAD`)**: Sensitive PII payloads (track names, event `title`, `description`, `location`, `attendees`, `raw_ics`) MUST be encrypted with per-tenant wrapped DEKs, unique 96-bit CSPRNG nonces, and canonical `AAD` (`tenant_id:table:record_id:v<scheme>`). Tenant erasure executes relational deletion plus DEK **Crypto-Shredding**.

## 5. Strict Commercial License Policy
Allowed SPDX licenses across Go and npm dependency trees: `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `Unlicense`, `CC0-1.0`, `BlueOak-1.0.0`, `Python-2.0`, `PostgreSQL`. All copyleft or source-available restrictive licenses (`GPL*`, `AGPL*`, `LGPL*`, `SSPL*`, `BSL*`/`BUSL*`, `EUPL*`, `CC-BY-NC*`) are strictly forbidden.

## 6. Reference Documentation (Read On-Demand)
- Unified Team & Product Master Prompt: `docs/MASTER_PROMPT.md`
- System Architecture & Threat Model: `docs/ARCHITECTURE.md`
- Architecture Decision Records: `docs/adr/ADR-01-magnetic-layout-solver.md` through `docs/adr/ADR-05-mvp-scope-nonsamd.md`
- Golden Solver Test Vectors: `specs/magnetic-solver-cases.json`
