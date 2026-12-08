# Timeline-Calendar

Commercial cloud-agnostic calendar platform pairing a canonical **IETF RFC 5545** Dual-Layer PostgreSQL 17 engine with a **1D Magnetic Timeline** (Final Cut Pro X paradigm) designed for visual cognitive ergonomics (*strictly Non-SaMD under EU MDR 2017/745, MDCG 2019-11 & MDCG 2025-4*).

## Quick Start

### Prerequisites
- **Go `1.27+`**
- **Node.js `24 LTS`** (`npm 11+`)
- **Python `3.10+`** (stdlib runner `dev.py`)
- **Docker Compose** *(optional locally for live PostgreSQL 17 `RLS` tests; mandatory in Gitea Actions CI)*

### Quality Gates (100% Local <-> Agent <-> CI Parity)
```bash
python dev.py fmt             # Format Go (gofmt) and Web (Prettier)
python dev.py fmt-check       # Verify formatting without modifying files
python dev.py check           # Run all 6 gates: Boundaries, Licenses, Non-SaMD, Linters, Golden Tests, Builds
python dev.py install-hooks   # Install .git/hooks/pre-commit gate
```

### Architecture & Team Governance
- [AGENTS.md](./AGENTS.md) — Root engineering, security, licensing, and Non-SaMD invariants
- [docs/MASTER_PROMPT.md](./docs/MASTER_PROMPT.md) — Unified architecture, UX ergonomics, security, and multi-agent development charter
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Hexagonal architecture & threat model
- [docs/adr/](./docs/adr/) — Formal Architecture Decision Records (`ADR-01` through `ADR-05`)
- [specs/magnetic-solver-cases.json](./specs/magnetic-solver-cases.json) — Cross-language Golden Test Suite (`Go 1.27 <-> TypeScript`)
- [.agents/plugins/tlc-team/](./.agents/plugins/tlc-team/) — Versioned 5-role Antigravity Engineering & Veto Subagent Team
- [infra/gitea-runner/README.md](./infra/gitea-runner/README.md) — Hardened self-hosted Gitea `act_runner` setup
