# Timeline-Calendar — System Architecture & Threat Model

## 1. Architectural Topology (Cloud-Agnostic Modular Monolith)

Timeline-Calendar adopts a strict **Hexagonal Modular Monolith** architecture split into two cleanly bounded deployable artifacts packaged into a single ~20 MB `distroless:nonroot` container for production (or run side-by-side in local development):

1. **`backend/` (Go 1.27)**:
   - `internal/domain`: Pure deterministic `1D Magnetic Layout Solver` (`solver`) and RFC 5545 classification & invariant models (`model`). Zero I/O dependencies.
   - `internal/ports`: Interfaces owned by the domain (`EnvelopeCipher`, `TimelineRepository`, `ICSFeedImporter`, `SyncOutbox`).
   - `internal/adapters/crypto`: `AES-256-GCM` per-tenant DEK Envelope Encryption with canonical `AAD` and GDPR Crypto-Shredding.
   - `internal/adapters/postgres`: `pgx/v5` transactional persistence enforcing PostgreSQL 17 `FORCE ROW LEVEL SECURITY` via `SET LOCAL app.current_tenant_id`.
   - `internal/adapters/httpapi`: Hardened REST API (`net/http`) enforcing security headers, request body limits, and deterministic preview/command endpoints.
2. **`web/` (TypeScript Strict + HTML5 Canvas 2D + React 19)**:
   - `src/domain`: Zero-dependency `1D Magnetic Layout Solver` (bit-identical to Go via `specs/magnetic-solver-cases.json`) and explicit `PLANNING` / `EXECUTING` finite state machine (`sessionFsm.ts`).
   - `src/adapters/canvas`: High-DPI proportional 2D Canvas renderer operating directly on integer UTC epoch minutes (`< 2 ms` per frame).
   - `src/app`: Minimal React 19 inspector, Media Pool / Non-Punitive Overflow drawer, and focused Play Mode (`EXECUTING`) surface.

## 2. Threat Model & Security Controls

| Threat Vector | Concrete Mitigation | Verification Gate |
| :--- | :--- | :--- |
| **SQL Bug / Cross-Tenant IDOR Leak** | PostgreSQL 17 `ENABLE` + `FORCE ROW LEVEL SECURITY` on every tenant table; runtime connects as `tlc_app_runtime` (`NOBYPASSRLS`, non-owner) with `set_config('app.current_tenant_id', $1, true)` inside every transaction. | Static SQL migration audit + live Postgres 17 cross-tenant isolation test (`rls_integration_test.go`). |
| **Database Dump / Disk / Backup Theft** | Envelope Encryption (`AES-256-GCM`, NIST SP 800-38D): external `KEK` wraps per-tenant 256-bit `DEK`; unique 96-bit CSPRNG nonce per field write. | `envelope_test.go` round-trip and tamper tests. |
| **Ciphertext Transplanting Attack** | Canonical `AAD` (`tenant_id:table:record_id:v<scheme>`) authenticated by GCM tag prevents moving encrypted blobs across tenants, tables, or records. | `TestEnvelopeRejectsAADTransplant` in `envelope_test.go`. |
| **GDPR Art. 17 Erasure on Immutable Backups** | Relational `DELETE` on live tables combined with **Crypto-Shredding** (zeroing wrapped `DEK` material and setting `shredded_at`), rendering historical backups mathematically undecryptable. | `TestCryptoShredTenant` in `envelope_test.go`. |
| **Supply-Chain & Copyleft Contamination** | Minimal stdlib-first dependency footprint (`pgx/v5` MIT on backend; `react` MIT on web runtime) + automated SPDX allowlist scanner blocking `GPL`/`AGPL`/`LGPL`/`SSPL`/`BSL`. | `assert_permissive_licenses()` in `python dev.py lint`. |
| **EU MDR 2017/745 SaMD Reclassification Drift** | Strict universal cognitive-ergonomics positioning + automated lexical scanner blocking clinical/diagnostic terms in code, SQL, and UI strings. | `assert_non_samd_lexicon()` in `python dev.py lint` + `tlc-ergonomics-reg` veto agent. |
