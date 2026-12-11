# Security Policy

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub Issues or Pull Requests.**

Use **GitHub Private Vulnerability Reporting** to disclose suspected vulnerabilities confidentially:

- **Channel**: [Report a vulnerability on GitHub](https://github.com/fede9k/Timeline-Calendar/security/advisories/new) (*Security → Advisories → Report a vulnerability*)
- **Include**: affected component/file path, minimal reproduction steps or proof-of-concept, and impact assessment.
- **Response Target**: initial triage acknowledgement within **7 days** on a best-effort open-source maintainer basis, followed by coordinated remediation prior to public disclosure.

## Supported Versions

| Branch / Version | Supported |
| :--- | :--- |
| `main` (HEAD) | Yes |
| Historical commits / unmaintained forks | No |

## Architectural Security & Deployment Scope

Timeline-Calendar implements defense-in-depth data protection controls verified continuously in CI (`python dev.py check`):

1. **Envelope Encryption (`AES-256-GCM` + Canonical `AAD`)**:
   - Sensitive calendar payloads are encrypted using per-tenant 256-bit Data Encryption Keys (`DEK`) wrapped by `TLC_MASTER_KEK_HEX`, unique 96-bit CSPRNG nonces per write, and canonical Associated Authenticated Data (`tenant_id:table:record_id:v<scheme>`) preventing cross-tenant or cross-record ciphertext transplanting.
   - Tenant erasure (`DELETE /api/v1/tenant`) performs relational deletion combined with cryptographic DEK shredding (**Crypto-Shredding**).
2. **PostgreSQL 17 `FORCE ROW LEVEL SECURITY` (`RLS`)**:
   - DDL migrations run as `tlc_migrator`, while runtime queries execute exclusively under `tlc_app_runtime` (`NOBYPASSRLS`) inside transactions binding `set_config('app.current_tenant_id', tenantID, true)`.
3. **Client Hardening**:
   - Strict `Content-Security-Policy: default-src 'self'`, zero third-party runtime CDN scripts, and zero persistence of tenant identifiers or PII in `localStorage` / `sessionStorage`.

### Important MVP Deployment Boundary (`X-Tenant-ID`)

In the current Phase 1 MVP (`docs/adr/ADR-05-mvp-scope-nonsamd.md`), `tlc-api` binds to loopback (`127.0.0.1:18080`) by default and scopes tenant workspaces via the `X-Tenant-ID` UUID v4 header **without a built-in user authentication/session gateway**.

- Do **not** bind or expose `tlc-api` directly to untrusted networks or the public Internet unless fronted by an authenticating reverse proxy / API gateway that enforces user authentication and overwrites `X-Tenant-ID` from verified server-side session claims.
- Always supply a cryptographically random 32-byte `TLC_MASTER_KEK_HEX` in persistent deployments, and change the local development PostgreSQL passwords defined in `docker-compose.yml` and `infra/postgres/init-roles.sql` before running outside `127.0.0.1`.
