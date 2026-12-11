# Open-Source Publication Decisions & Pre-Release Record

- **Date**: 2026-12-11
- **Repository**: `https://github.com/fede9k/Timeline-Calendar`
- **Status**: Approved by Product Owner (Phase 0 locked; Pre-Flight Gates verified)

---

## Phase 0 — Irrevocable Product Owner Decisions

| ID | Decision Area | Approved Resolution | Rationale & Impact |
| :--- | :--- | :--- | :--- |
| **D1** | Target GitHub Coordinates | `github.com/fede9k/Timeline-Calendar` | Canonical public upstream repository under maintainer account `fede9k`. |
| **D2** | Git Commit Identity & Historical Hygiene | Full history rewrite across all initial commits (`16731925+fede9k@users.noreply.github.com`) + historical blob sanitization | Eliminates personal developer email exposure and private LAN/homelab identifiers across `git log --all` and `git log -p --all` prior to initial public push. |
| **D3** | Go Module Path | `github.com/fede9k/Timeline-Calendar/backend` | Matches exact MixedCase GitHub repository path across `backend/go.mod` and all Go internal imports so `go install github.com/fede9k/Timeline-Calendar/backend/cmd/tlc-api@latest` resolves cleanly. |
| **D4** | Public Continuous Integration | Add `.github/workflows/ci.yml` with 40-char commit-SHA pinned Actions and `permissions: contents: read` alongside `.gitea/workflows/ci.yml` | Enforces 100% 6-gate parity (including live PostgreSQL 17 `NOBYPASSRLS` integration tests) on public Pull Requests while hardening third-party Action supply-chain pins. |
| **D5** | Repository Visibility & SPDX License | **Public** repository licensed under **`Apache-2.0`** (`LICENSE` + `web/package.json`) | Permissive commercial-friendly open-source license with explicit patent grant and patent retaliation clause, fully aligned with `dev.py` SPDX policy. |
| **D6** | Internal Pre-Release Working Notes | Archive ad-hoc internal audit prompts/notes outside the repository; publish this sanitized decision record | Prevents meta-documentation from re-introducing scrubbed developer PII or private network hostnames into the public tree. |

---

## Pre-Release Verification Summary

- **Mechanical Quality Suite (`python dev.py fmt-check` & `python dev.py check`)**: 6/6 gates passing (`0` lint warnings, Golden Suites Go/TS bit-identical, static Go binary + production web bundle built cleanly).
- **Commit Identity Audit (`git log --all`)**: 100% `fede9k <16731925+fede9k@users.noreply.github.com>`.
- **Full Historical Diff Audit (`git log -p --all`)**: `0` personal email occurrences, `0` private infrastructure hostnames, `0` secrets or credentials.
- **Onboarding & Governance Artifacts**: `LICENSE` (`Apache-2.0`), `.env.example`, `README.md` (< 10 min Quick Start), `CONTRIBUTING.md`, and `docs/SECURITY.md` present and verified in isolated clean-room clone.
