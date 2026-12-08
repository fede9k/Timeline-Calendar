---
trigger: glob
globs: "**/backend/**"
description: "Go 1.27 hexagonal architecture, PostgreSQL 17 RLS, and AES-256-GCM envelope encryption rules for backend/"
---

# Go 1.27 Backend Invariants (`backend/`)

1. **Domain Purity**: Files under `backend/internal/domain/` must use pure deterministic Go stdlib types only (`int64` UTC epoch minutes, slices, value structs). Never import `internal/adapters`, `database/sql`, `net/http`, `os`, or `pgx`.
2. **Error Handling & Concurrency**:
   - Never use `panic` for recoverable runtime errors or user input. Wrap errors with context (`fmt.Errorf("context: %w", err)`).
   - Propagate `context.Context` as the first parameter of every port/adapter I/O method and enforce explicit timeouts on HTTP servers and DB transactions.
3. **PostgreSQL 17 RLS Enforcement**:
   - Every tenant-scoped DB query MUST run inside a transaction opened via `postgres.WithTenantTx(ctx, pool, tenantID, fn)` which executes `SELECT set_config('app.current_tenant_id', $1, true)` before any DML/SELECT.
   - Never grant `BYPASSRLS` or table ownership to `tlc_app_runtime`.
4. **Envelope Encryption (`AES-256-GCM`)**:
   - Always generate a fresh 12-byte nonce from `crypto/rand` per write.
   - Always bind `AAD` to `tenantID`, logical table/entity name, `recordID`, and `encryptionScheme` to prevent cross-row or cross-tenant ciphertext transplanting.
