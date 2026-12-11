# Timeline-Calendar

Cloud-agnostic calendar system combining a canonical **IETF RFC 5545** engine with a **Full-Viewport Horizontal Multi-Track NLE Timeline** (Google Calendar fixed-time multi-calendar events arranged on a Final Cut Pro X horizontal timeline with deterministic sub-lane overlap stacking, `[` / `]` edge trimming, `Blade [B]` splitting, panoramic navigator, and Event Inspector).

- **Architecture**: Strict Hexagonal Go 1.27 backend (`backend/`) + framework-free TypeScript strict calendar domain and 60fps High-DPI HTML5 Canvas 2D UI (`web/`), verified by cross-language Golden Test Suites (`specs/`).
- **Security & Privacy (GDPR Art. 17/25/32)**: Per-tenant `AES-256-GCM` Envelope Encryption with canonical `AAD`, GDPR DEK **Crypto-Shredding**, and PostgreSQL 17 `FORCE ROW LEVEL SECURITY` (`NOBYPASSRLS`).
- **Regulatory Scope**: Universal visual planning and cognitive ergonomics software — strictly **Non-SaMD** under EU MDR 2017/745 (MDCG 2019-11 & MDCG 2025-4), mechanically enforced in CI.
- **License**: [Apache-2.0](./LICENSE) (100% permissive dependency tree enforced mechanically).

---

## Quick Start (< 10 Minutes)

### Prerequisites
- **Go `1.27+`**
- **Node.js `24 LTS`** (`npm 11+`)
- **Python `3.10+`** (zero external dependencies; runs unified stdlib `dev.py` gates)
- **Docker Compose** *(optional locally for live PostgreSQL 17 `RLS` integration tests and production container builds)*

### 1. Configure Local Environment & Install Web Dependencies
```bash
cp .env.example .env
cd web && npm ci && cd ..
```
*(Optional: set a persistent 32-byte hex `TLC_MASTER_KEK_HEX` in `.env` via `python -c "import secrets; print(secrets.token_hex(32))"`; if omitted, `tlc-api` generates an ephemeral CSPRNG master KEK per process run).*

### 2. Run Backend API & NLE Web Workspace
Start the Go API server (`127.0.0.1:18080` by default):
```bash
cd backend
go run ./cmd/tlc-api
```
In a second terminal, start the Vite development server (`http://localhost:5173`, proxying `/api` to `127.0.0.1:18080`):
```bash
cd web
npm run dev
```
*(Note: the web workspace is local-first and remains fully interactive offline even when `tlc-api` is not running).*

### 3. Run All 6 Mechanical Quality Gates
```bash
python dev.py fmt             # Auto-format Go (gofmt) and Web (Prettier)
python dev.py fmt-check       # Read-only formatting check
python dev.py check           # All 6 gates: Boundaries, Licenses, Non-SaMD, Linters, Golden Tests, Builds
python dev.py install-hooks   # Install local .git/hooks/pre-commit gate
```

### 4. (Optional) Run Live PostgreSQL 17 `FORCE ROW LEVEL SECURITY` Integration Tests
```bash
docker compose up -d
```
Then run `python dev.py test` with:
- `TLC_TEST_ADMIN_DATABASE_URL=postgres://tlc_migrator:tlc_migrator_local_dev@127.0.0.1:5432/timeline_calendar?sslmode=disable`
- `TLC_TEST_APP_DATABASE_URL=postgres://tlc_app_runtime:tlc_runtime_local_dev@127.0.0.1:5432/timeline_calendar?sslmode=disable`

---

## Security & Deployment Posture

The current Phase 1 MVP (`ADR-05`) is designed for **local-first / single-workstation or trusted private-network evaluation** (`X-Tenant-ID` UUID v4 header isolation without a built-in public HTTP authentication layer). **Do not expose `tlc-api` directly to the public Internet** without placing an authenticating reverse proxy / API gateway in front of it. See [docs/SECURITY.md](./docs/SECURITY.md) for full details and private vulnerability reporting.

## Documentation & Governance

- [AGENTS.md](./AGENTS.md) — Engineering, hexagonal boundary, security, licensing, and Non-SaMD invariants
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Contributor workflow, Conventional Commits, and Definition of Done
- [docs/SECURITY.md](./docs/SECURITY.md) — Security model and private vulnerability disclosure policy
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Hexagonal architecture & threat model
- [docs/MASTER_PROMPT.md](./docs/MASTER_PROMPT.md) — Unified architecture, UX ergonomics, and multi-agent charter
- [docs/adr/](./docs/adr/) — Architecture Decision Records (`ADR-01` through `ADR-05`)
- [specs/](./specs/) — Cross-language Golden Test Suites (`track-lane-packing-cases.json`, `magnetic-solver-cases.json`)
- [infra/gitea-runner/README.md](./infra/gitea-runner/README.md) — Hardened self-hosted Gitea `act_runner` setup
