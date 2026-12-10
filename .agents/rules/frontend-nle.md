---
trigger: glob
globs: "**/web/**"
description: "TypeScript strictness, 60fps HTML5 Canvas 2D multi-track horizontal calendar rendering, and Obsidian Studio NLE Design System invariants for web/"
---

# Frontend Horizontal Multi-Track NLE Calendar Invariants (`web/`)

1. **Strict Type Safety & Clean Modularity**:
   - Never use `any`, `@ts-ignore`, non-null assertions (`!`), or unchecked array indexing (`noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` are enforced).
   - Keep React components small, single-responsibility, and free of ad-hoc inline `style={{ ... }}` dictionaries (use semantic CSS Custom Properties / design tokens; reserve inline styles strictly for dynamic runtime geometry such as synchronized track row heights `height: row.heightPx`).
2. **Domain Isolation & Cross-Language Parity**:
   - `web/src/domain/` must remain 100% framework-free (zero imports from `react`, `react-dom`, CSS, DOM APIs, `../adapters`, or `../app`).
   - `web/src/domain/trackLayout.ts` (`packSubLanes`) must produce bit-identical results to `backend/internal/domain/tracklayout` on `specs/track-lane-packing-cases.json`.
3. **60fps Full-Viewport Multi-Track Canvas 2D & Fixed-Time Calendar Physics**:
   - Full-viewport NLE layout (`100vw × 100vh`, `overflow: hidden`, zero page scroll).
   - X-axis is continuous horizontal civil wall-clock time (`civilTime.ts` integer epoch minutes); Y-axis is sticky `Tutto il giorno` + Calendar Tracks (`CalendarTrack`) with automatic sub-lane stacking for overlapping events.
   - Events preserve 100% Google Calendar fixed-time semantics (never automatically ripple or displace unrelated events); support direct NLE manipulation (`Selezione [A]`, `[` / `]` edge trim, `Lametta [B]` split, `Mano [H]` pan, `Snap [N]` edge alignment, cursor-anchored wheel zoom, panoramic minimap lens, and 50-level coalesced Undo/Redo).
4. **CSP `'self'`, GDPR & Design Craft**:
   - Respect `Content-Security-Policy: default-src 'self'` (never load external CDN fonts/scripts and never read/write `localStorage` or `sessionStorage`).
   - Enforce `font-variant-numeric: tabular-nums` on all timecodes/durations and `1.5px`-stroke vector SVG iconography (never Unicode/ASCII symbol hacks).
