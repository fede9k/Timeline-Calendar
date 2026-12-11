---
name: tlc-security-license-audit
description: >-
  Execute a comprehensive security, GDPR privacy (AES-256-GCM + AAD, PostgreSQL RLS, Crypto-Shredding),
  EU MDR 2017/745 Non-SaMD lexicon, and commercial SPDX license audit on Timeline-Calendar.
---

# Security, Non-SaMD & Commercial License Audit Runbook

Execute every check below sequentially and report verified evidence (exit codes and test outputs):

## 1. Automated 6-Gate Mechanical Audit
Run the unified project gate from repository root:
```powershell
python dev.py check
```
Confirm exit code `0` across:
- Hexagonal domain boundary check (`backend/internal/domain` & `web/src/domain`)
- Permissive commercial license allowlist (`MIT`, `Apache-2.0`, `BSD-2/3-Clause`, `ISC`, `0BSD`, `Unlicense`, `CC0-1.0`, `BlueOak-1.0.0`, `Python-2.0`, `PostgreSQL`)
- EU MDR 2017/745 Non-SaMD banned clinical vocabulary scan
- Static analysis (`go vet` / `golangci-lint`, `eslint --max-warnings 0`, `tsc --noEmit`)
- Cross-language Golden Solver parity & unit tests

## 2. Cryptographic Envelope & AAD Audit
Inspect `backend/internal/adapters/crypto/` and verify:
1. Every encryption call generates a 96-bit nonce via `crypto/rand.Read`.
2. `AAD` binds `tenant_id`, logical table/entity, `record_id`, and `encryption_scheme`.
3. `go test -v ./internal/adapters/crypto/...` passes tamper, AAD-transplant, and DEK Crypto-Shredding tests.

## 3. PostgreSQL 17 Row-Level Security (`RLS`) Audit
Inspect `backend/migrations/` and `backend/internal/adapters/postgres/`:
1. Every tenant-scoped table has `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
2. `tlc_app_runtime` is created with `NOBYPASSRLS` and is NOT the table owner (`tlc_migrator` owns DDL).
3. When Docker / PostgreSQL 17 is running, set `TLC_TEST_ADMIN_DATABASE_URL` and `TLC_TEST_APP_DATABASE_URL` and run `go test -v ./internal/adapters/postgres/...` to verify cross-tenant read/write rejection.
