# Contributing to Timeline-Calendar

Thank you for your interest in contributing to **Timeline-Calendar**. Every change is validated mechanically through a single zero-dependency runner (`dev.py`) so local workstations and CI behave identically.

## Prerequisites

- **Go `1.27+`**
- **Node.js `24 LTS`** (`npm 11+`)
- **Python `3.10+`** (stdlib only)
- **Docker Compose** *(optional locally for live PostgreSQL 17 `RLS` integration tests; executed automatically in CI)*

## Local Setup

```bash
cp .env.example .env
cd web && npm ci && cd ..
python dev.py install-hooks
```

## Mandatory Definition of Done (`python dev.py check`)

Before opening a Pull Request, both commands below **must exit with code `0` and zero warnings**:

```bash
python dev.py fmt-check
python dev.py check
```

`python dev.py check` enforces 6 non-negotiable gates:

1. **Hexagonal Domain Purity**:
   - `backend/internal/domain/**` must use pure Go stdlib only (zero imports from `internal/adapters`, `cmd/`, `net/http`, `database/sql`, `os/exec`, or `pgx`).
   - `web/src/domain/**` must remain 100% framework-free (zero imports from `react`, `react-dom`, `../adapters`, `../app`, DOM globals, or network I/O).
2. **Permissive Commercial SPDX Allowlist**:
   - Runtime dependencies across `backend/go.mod` and `web/package-lock.json` are restricted to `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `Unlicense`, `CC0-1.0`, `BlueOak-1.0.0`, `Python-2.0`, and `PostgreSQL`. Copyleft and source-available restrictive licenses (`GPL*`, `AGPL*`, `LGPL*`, `SSPL*`, `BSL/BUSL`) fail the build immediately.
3. **EU MDR 2017/745 Non-SaMD Boundary**:
   - Timeline-Calendar is universal visual planning and cognitive ergonomics software. Clinical, diagnostic, medical, or therapeutic terminology is strictly prohibited across identifiers, SQL schemas, comments, and UI copy.
4. **Static Analysis**:
   - `go vet ./...` (and `golangci-lint run ./...` when installed), `eslint . --max-warnings 0`, and `tsc --noEmit`.
5. **Cross-Language Golden Parity & Unit Suites**:
   - Changes to multi-track sub-lane overlap packing or magnetic timeline layout **must update `specs/track-lane-packing-cases.json` or `specs/magnetic-solver-cases.json` first** and pass identically in both Go (`go test ./...`) and TypeScript (`vitest run`).
6. **Production Builds**:
   - Static `CGO_ENABLED=0` build of `backend/cmd/tlc-api` and production bundle build of `web/`.

## Commit Convention

Use [Conventional Commits](https://www.conventionalcommits.org/) matching the existing linear history, for example:
- `feat(web): ...`
- `fix(api): ...`
- `docs(governance): ...`
- `chore(ci): ...`

Never commit secrets, credentials, `.env` files, or real personal data (`PII`).

## License

By submitting a contribution to this repository, you agree that your contribution is licensed under the [Apache License, Version 2.0](./LICENSE) (Section 5, *Submission of Contributions*).
