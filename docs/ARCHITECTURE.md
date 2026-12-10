# Timeline-Calendar — System Architecture & Threat Model

## 1. Architectural Topology (Cloud-Agnostic Modular Monolith)

Timeline-Calendar adopts a strict **Hexagonal Modular Monolith** architecture split into two cleanly bounded deployable artifacts packaged into a single ~20 MB `distroless:nonroot` container for production (or run side-by-side in local development):

1. **`backend/` (Go 1.27)**:
   - `internal/domain`: Pure deterministic Multi-Track Sub-Lane Overlap Packer (`tracklayout`), layout solver, and RFC 5545 classification models (`model`). Zero I/O dependencies.
   - `internal/ports`: Interfaces owned by the domain (`EnvelopeCipher`, `CalendarStore`, `WorkspaceStore`, `ICSFeedImporter`, `SyncOutbox`).
   - `internal/adapters/crypto`: `AES-256-GCM` per-tenant DEK Envelope Encryption with canonical `AAD` and GDPR Crypto-Shredding.
   - `internal/adapters/calendarstore`: Multi-track fixed-time calendar store keeping zero plaintext PII in memory at rest (`calendar_tracks` + `calendar_events` sealed via `EnvelopeCipher`).
   - `internal/adapters/postgres`: `pgx/v5` transactional persistence enforcing PostgreSQL 17 `FORCE ROW LEVEL SECURITY` (`0001` & `0002_calendar_tracks_and_events_rls.sql`) via `SET LOCAL app.current_tenant_id`.
   - `internal/adapters/httpapi`: Hardened REST API (`net/http`) enforcing security headers, request body limits, and `/api/v1/calendar` + `/api/v1/calendar/mutations` endpoints.
2. **`web/` (TypeScript Strict + HTML5 Canvas 2D + React 19)**:
   - `src/domain`: Zero-dependency integer civil wall-clock calendar engine (`civilTime.ts`), multi-track sub-lane packer (`trackLayout.ts`, bit-identical to Go via `specs/track-lane-packing-cases.json`), bidirectional RFC 5545 `.ics` engine (`calendarIcs.ts`), and 50-level undoable NLE calendar state machine (`calendarSession.ts`).
   - `src/adapters/canvas`: Full-viewport High-DPI 2D Canvas multi-track horizontal timeline + panoramic month navigator (`HorizontalCalendarCanvas.ts`).
   - `src/app`: Full-screen (`100vw × 100vh`) NLE workspace with FCPX tool palette (`Selezione [A]`, `Lametta [B]`, `Mano [H]`, `Snap [N]`), synchronized left calendar track headers, and right-hand Google Calendar Event Inspector.

## 2. Threat Model & Security Controls

| Threat Vector | Concrete Mitigation | Verification Gate |
| :--- | :--- | :--- |
| **SQL Bug / Cross-Tenant IDOR Leak** | PostgreSQL 17 `ENABLE` + `FORCE ROW LEVEL SECURITY` on every tenant table; runtime connects as `tlc_app_runtime` (`NOBYPASSRLS`, non-owner) with `set_config('app.current_tenant_id', $1, true)` inside every transaction. | Static SQL migration audit + live Postgres 17 cross-tenant isolation test (`rls_integration_test.go`). |
| **Database Dump / Disk / Backup Theft** | Envelope Encryption (`AES-256-GCM`, NIST SP 800-38D): external `KEK` wraps per-tenant 256-bit `DEK`; unique 96-bit CSPRNG nonce per field write. | `envelope_test.go` round-trip and tamper tests. |
| **Ciphertext Transplanting Attack** | Canonical `AAD` (`tenant_id:table:record_id:v<scheme>`) authenticated by GCM tag prevents moving encrypted blobs across tenants, tables, or records. | `TestEnvelopeRejectsAADTransplant` in `envelope_test.go`. |
| **GDPR Art. 17 Erasure on Immutable Backups** | Relational `DELETE` on live tables combined with **Crypto-Shredding** (zeroing wrapped `DEK` material and setting `shredded_at`), rendering historical backups mathematically undecryptable. | `TestCryptoShredTenant` in `envelope_test.go`. |
| **Supply-Chain & Copyleft Contamination** | Minimal stdlib-first dependency footprint (`pgx/v5` MIT on backend; `react` MIT on web runtime) + automated SPDX allowlist scanner blocking `GPL`/`AGPL`/`LGPL`/`SSPL`/`BSL`. | `assert_permissive_licenses()` in `python dev.py lint`. |
| **EU MDR 2017/745 SaMD Reclassification Drift** | Strict universal cognitive-ergonomics positioning + automated lexical scanner blocking clinical/diagnostic terms in code, SQL, and UI strings. | `assert_non_samd_lexicon()` in `python dev.py lint` + `tlc-ergonomics-reg` veto agent. |
