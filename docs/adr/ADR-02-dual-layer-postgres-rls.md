# ADR-02: Dual-Layer PostgreSQL 17 Schema, Command Concurrency, RLS & Envelope AEAD

- **Status**: Accepted
- **Owners**: `[SYS-ARCH]`, `[APPSEC-LIC]`

## Context
RFC 5545 (`VEVENT`/`VTODO`) only records materialized absolute timestamps (`DTSTART`, `DTEND`). Overwriting `DTSTART`/`DTEND` directly on every magnetic shift destroys `target_duration_min`, breaks *Pull Ripple* recovery when an earlier block finishes early, prevents re-merging *Auto-Split* slices, and causes offline multi-device race conditions. Simultaneously, calendar PII and private planning telemetry require defense-in-depth protection under GDPR Art. 17, 25, and 32.

## Decision
1. **Dual-Layer Relational State**:
   - **Layer A (`rfc5545_items`)**: Canonical RFC 5545 ledger with generated `tstzrange` (`GiST` indexed) and recurrence attributes (`rrule`, `recurrence_id_utc`). Daily magnetic adjustments on recurring tasks create silent `RECURRENCE-ID` overrides without modal prompts.
   - **Layer B (`magnetic_storyline_nodes`, `anchor_transition_buffers`)**: Stores sequential `storyline_rank`, `target_duration_min`, `min_viable_slice_min`, `split_policy`, `node_state` (`MEDIA_POOL`, `SCHEDULED`, `OVERFLOW_POOL`, `COMPLETED`), and local J/L buffers keyed by `(tenant_id, source_id, ical_uid, recurrence_key)` even for immutable external `.ics` feeds.
2. **Idempotent Layer-B Intent Commands**:
   - Clients submit idempotent commands (`applied_intent_commands`: `command_id UUID`, `base_revision BIGINT`, `payload`) mutating Layer B; the Go backend re-runs `solver.Solve()` inside the transaction to materialize Layer A.
3. **PostgreSQL 17 `FORCE ROW LEVEL SECURITY`**:
   - Migrations execute as `tlc_migrator` (table owner). The API server connects exclusively as `tlc_app_runtime` (`NOBYPASSRLS`) and sets `set_config('app.current_tenant_id', tenantID, true)` at transaction start.
4. **Envelope Encryption (`AES-256-GCM` + `AAD`) & E2EE Vault Readiness**:
   - PII payloads are stored in typed encrypted containers (`encryption_scheme SMALLINT`, `dek_version INT`, `nonce BYTEA`, `ciphertext BYTEA`) using per-tenant wrapped 256-bit DEKs and `AAD = tenant_id:table:record_id:v<scheme>`.
   - `encryption_scheme = 1` denotes server-side Envelope AEAD (MVP default, enabling background `.ics`/CalDAV sync); `encryption_scheme = 2` is reserved for future client-side WebCrypto E2EE Vault items with zero schema migration required.
