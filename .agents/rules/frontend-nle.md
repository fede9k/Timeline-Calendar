---
trigger: glob
globs: "**/web/**"
description: "TypeScript strictness, 60fps HTML5 Canvas 2D timeline rendering, and PLANNING/EXECUTING UX FSM invariants for web/"
---

# Frontend NLE & Cognitive Ergonomics Invariants (`web/`)

1. **Strict Type Safety**: Never use `any`, `@ts-ignore`, or unchecked array indexing (`noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` are enforced).
2. **Domain Isolation & Solver Parity**:
   - `web/src/domain/` must remain 100% framework-free (zero imports from `react`, DOM APIs, `../adapters`, or `../app`).
   - `web/src/domain/solver.ts` must produce bit-identical results to `backend/internal/domain/solver` on `specs/magnetic-solver-cases.json`.
3. **60fps Proportional Canvas 2D Performance**:
   - Compute layout coordinates from integer epoch minutes (`number`), avoiding per-frame `new Date()` allocations or DOM layout thrashing.
   - Render a **1D Primary Magnetic Storyline** alongside **Timecode Anchors (with J/L pre/post buffer handles)** and **Past-Dimming Playhead**; never introduce arbitrary parallel multi-track flexible task lanes.
4. **Cognitive Ergonomics & Non-Punitive UX**:
   - Maintain strict state separation between **Edit Mode (`PLANNING`)** and **Play Mode (`EXECUTING`)**. In `EXECUTING`, hide the full timeline grid to eliminate meta-procrastination, surfacing only the active block, *First Frame* trigger, silent spatial progress, and atomic actions (`+15m`, `Complete Early`, `Micro-Slice 5m`).
   - Clips pushed past `dayOutPointMin` transition neutrally to `OVERFLOW_POOL`—never render punitive red failure badges or broken streaks.
