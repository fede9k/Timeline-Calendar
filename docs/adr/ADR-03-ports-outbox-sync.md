# ADR-03: Hexagonal Sync Ports, Zero-Tagging Import Heuristics & Coalesced Outbox

- **Status**: Accepted
- **Owners**: `[SYS-ARCH]`, `[SCOPE-REG]`

## Context
Importing external calendars must require zero manual tagging of hundreds of existing events, while ripple edits on a user's flexible tasks must never trigger HTTP write-back storms, webhook echo loops, or unauthorized rescheduling of meetings with external attendees.

## Decision
1. **Two-Phase Delivery**:
   - **Phase 1 (MVP Core)**: Native PostgreSQL engine + 1D Magnetic Solver + read-only `.ics` file import and `webcal://` subscription adapter behind `ports.ICSFeedImporter`.
   - **Phase 2**: Bi-directional CalDAV (RFC 4791) and Google Calendar OAuth2 adapters behind `ports.SyncOutbox`.
2. **Deterministic Zero-Tagging Classification (`ClassifyRFC5545Item`)**:
   - `is_all_day == true` (`VALUE=DATE`) or `TRANSP == "TRANSPARENT"` -> `REFERENCE_HEADER` (displayed in non-colliding top header).
   - `component_type == "VEVENT"` with `has_external_attendees == true` or `source_readonly == true` -> `HARD_LOCKED_ANCHOR` (backend domain policy rejects any automatic ripple mutation).
   - `component_type == "VEVENT"` owned by user with zero external attendees -> `SOFT_LOCKED_ANCHOR` (fixed by default during ripple, explicitly movable by direct user drag).
   - `component_type == "VTODO"` or flexible storyline block -> `MAGNETIC_CLIP`.
3. **Coalesced Outbox & Anti-Echo Fingerprinting**:
   - Phase 2 external mutations write to `sync_outbox` with `coalesce_until_utc` debounce windows so multiple rapid `+15m` / drag adjustments consolidate into a single outbound batch, tagged with `origin_fingerprint` (`SHA-256` of canonical state) to drop self-triggered webhook echoes.
