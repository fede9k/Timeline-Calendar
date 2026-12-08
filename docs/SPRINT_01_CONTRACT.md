# Sprint 01 Specification — Phase 1 MVP Core (`ADR-01` .. `ADR-05`)

## 1. Objective
Deliver the first end-to-end usable vertical slice of **Timeline-Calendar** strictly within Phase 1 MVP boundaries (`ADR-05`):
1. **RFC 5545 Read-Only `.ics` Import with Deterministic Zero-Tagging Classification (`ADR-03`)**.
2. **Encrypted Dual-Layer Workspace & Idempotent Layer-B Intent Command Engine (`ADR-02`)** with `AES-256-GCM` + canonical `AAD` encryption at rest and GDPR Art. 17 **Crypto-Shredding** erasure.
3. **Interactive Cross-Platform NLE Workspace (`ADR-04`)**:
   - Deterministic Command **Undo / Redo** stack (`1-gesture undo`).
   - **Media Pool** task creation with *First Frame* physical initiation step and neutral optional *Empirical Duration Mirror* hint (*"Observed average for similar blocks: ~Xm"*).
   - **1-Gesture Split Policy Toggle** (`AUTO_SPLIT` vs `JUMP_OVER`) with live Ghost Collision preview on the 1D Storyline.
   - **Desktop Horizontal Proportional Canvas 2D** (keyboard NLE shortcuts + pointer hit-testing/skimming) AND **Mobile 1-Thumb Vertical Proportional Canvas 2D** with **3 discrete zoom levels** (`Focus 2h`, `Workday 8h`, `Full Day`).
   - Strict separation between **Edit Mode (`PLANNING`)** and **Play Mode (`EXECUTING`)**, plus neutral non-punitive `OVERFLOW_POOL`.

---

## 2. Backend Contract (`backend/` — Owner: `tlc-sys-arch`)

### 2.1 Zero-Dependency RFC 5545 `.ics` Adapter (`backend/internal/adapters/ics`)
- Implements RFC 5545 §3.1 line unfolding (`CRLF` or `LF` followed by single `SPACE` or `HTAB`), bounded to `maxICSBytes = 1 MiB` and `maxComponents = 2000` (DoS protection).
- Extracts `VEVENT` and `VTODO`:
  - `UID` (required per component; reject malformed items cleanly or skip with structured warning).
  - `DTSTART`, `DTEND` supporting `VALUE=DATE` (`YYYYMMDD` -> `isAllDay = true`), UTC `YYYYMMDDTHHMMSSZ`, and `TZID=<IANA_Name>:YYYYMMDDTHHMMSS` (resolved via Go stdlib `time.LoadLocation`, falling back to UTC if an unknown proprietary TZID is encountered without crashing).
  - `TRANSP` (`TRANSPARENT` vs default `OPAQUE`).
  - `ORGANIZER` & `ATTENDEE`: sets `hasExternalAttendees = true` whenever at least one `ATTENDEE` differs from `ORGANIZER` (or any `ATTENDEE` is present when `ORGANIZER` is absent).
  - `SUMMARY`, `DESCRIPTION`, `LOCATION`, `RRULE`.
- Classifies each item via `model.ClassifyRFC5545Item` (`sourceReadonly = true` for imported `.ics` feeds, mapping timed `VEVENT` to `HARD_LOCKED_ANCHOR`, all-day/transparent to `REFERENCE_HEADER`, and `VTODO` to `MAGNETIC_CLIP`).

### 2.2 Encrypted Dual-Layer Command Store & Ports (`backend/internal/ports`, `backend/internal/adapters/workspace`)
- Stores all PII (`title`, `description`, `location`, `firstFrame`, `rawICS`) exclusively inside `ports.EncryptedContainer` sealed via `crypto.EnvelopeService` (`AES-256-GCM` + `AAD = tenant_id:table:record_id:s1:v<dek_version>`). Plaintext PII is NEVER stored at rest in structs/maps/rows or written to logs.
- Maintains tenant-isolated Dual-Layer state keyed by `(tenantID, dayDate)` with monotonic `revision int64` and idempotent `appliedCommandIDs`:
  - Duplicate `commandId` returns the current snapshot (`200 OK`, idempotent replay).
  - Stale `baseRevision` (when `baseRevision > 0 && baseRevision != currentRevision`) returns `409 Conflict`.
  - Automatic ripple attempts targeting a `HARD_LOCKED_ANCHOR` return `422 Unprocessable Entity` (`model.ErrHardLockedRippleForbidden`).

### 2.3 Hardened HTTP Endpoints (`backend/internal/adapters/httpapi`)
Tenant scope header: `X-Tenant-ID: <UUID>` (validated strictly via `postgres.ValidateTenantUUID`; missing/invalid returns `400 Bad Request`).
1. `GET /healthz` -> `200 OK` `{"status":"ok"}`
2. `POST /api/v1/timeline/solve-preview` -> Pure stateless solver preview (`64 KiB` limit).
3. `GET /api/v1/workspaces/{day}` (`YYYY-MM-DD`) -> Decrypts and returns tenant day snapshot (`revision`, `dayInPointMin`, `dayOutPointMin`, `playheadMin`, `anchors`, `storyline`, `mediaPool`, `durationMirrorHints`, `layout`).
4. `POST /api/v1/workspaces/{day}/commands` (`64 KiB` limit) -> Applies idempotent Layer-B Intent Command (`ADD_POOL_ITEM`, `SCHEDULE_POOL_ITEM`, `UNSCHEDULE_TO_POOL`, `PUSH_RIPPLE_15M`, `COMPLETE_ACTIVE_EARLY`, `MICRO_SLICE_5M`, `SET_SPLIT_POLICY`, `ADJUST_ANCHOR_BUFFER`, `SCRUB_PLAYHEAD`), re-runs `solver.Solve`, updates private duration mirror aggregates on completion, and returns updated snapshot.
5. `POST /api/v1/workspaces/{day}/import-ics` (`1 MiB` limit) -> Parses read-only `.ics` payload, seals PII with tenant DEK, populates Layer A/B for `{day}`, re-runs `solver.Solve`, and returns updated snapshot.
6. `DELETE /api/v1/tenant` -> Executes relational tenant state wipe + `EnvelopeService.CryptoShredTenant(ctx, tenantID)` (`200 OK` `{"status":"erased"}`), ensuring subsequent reads or historical ciphertexts are permanently undecryptable.

---

## 3. Frontend Contract (`web/` — Owner: `tlc-nle-runtime`)

### 3.1 Pure Domain Extensions (`web/src/domain/`)
- Zero React/DOM/HTTP imports.
- Extend `sessionFsm.ts` with:
  - Bounded **Undo / Redo history stack** (`UNDO`, `REDO`, max 50 snapshots) preserving 1-gesture reversibility.
  - Actions: `ADD_MEDIA_POOL_ITEM`, `SCHEDULE_POOL_ITEM`, `RETURN_CLIP_TO_POOL`, `TOGGLE_CLIP_SPLIT_POLICY` (`AUTO_SPLIT` <-> `JUMP_OVER`), `IMPORT_ICS_TEXT` (pure client-side RFC 5545 `.ics` fast parser for instant `< 2 ms` offline/local import + optional API sync), `SET_VIEW_LAYOUT` (`DESKTOP_HORIZONTAL` | `MOBILE_VERTICAL`), `SET_MOBILE_ZOOM` (`FOCUS_2H` | `WORKDAY_8H` | `FULL_DAY`).
  - Neutral **Empirical Duration Mirror** helper computing median/mean observed elapsed minutes by normalized title token from local session history (`"Observed average for similar blocks: ~Xm"` — strictly neutral, optional, non-punitive).

### 3.2 High-DPI Dual-Surface Canvas 2D Renderer (`web/src/adapters/canvas/`)
- Supports both:
  - **Desktop Horizontal NLE Strip**: timecode ruler, Reference Header badge bar, Timecode Anchors with J/L pre/post buffer wings, 1D Primary Magnetic Storyline with visual bridge connector when a clip is `Auto-Split` across an anchor, Past-Dimming Playhead, and pointer click/scrub coordinate conversion (`xToMinute` / hit-testing).
  - **Mobile 1-Thumb Vertical Strip**: top-to-bottom proportional time flow scoped to the selected discrete zoom window (`Focus 2h` centered around playhead, `Workday 8h`, or `Full Day`), wide single-thumb hit regions, zero multi-column clutter.

### 3.3 Ergonomic UI & Non-Punitive Guardrails (`web/src/app/App.tsx`)
- **Desktop Keyboard Shortcuts** (active when focus is not inside a text `<input>`/`<textarea>`):
  - `Space`: Toggle `PLANNING` <-> `EXECUTING`
  - `Ctrl+Z` / `Cmd+Z`: `UNDO` (`Ctrl+Shift+Z`: `REDO`)
  - `+` / `=`: `PUSH_RIPPLE_15M`
  - `m` / `M`: `MICRO_SLICE_5M`
- **Zero Clinical/Medical Lexicon & Zero Punitive Visuals**:
  - Neutral slate/amber/blue/green palette; `OVERFLOW_POOL` framed neutrally as *"Held for Next Morning Assembly"*; zero red error badges, zero streaks, zero modal *"This occurrence or whole series?"* popups.
- Vite dev proxy (`/api` -> `http://127.0.0.1:8080`) with graceful offline-first local fallback when backend is unreachable.
