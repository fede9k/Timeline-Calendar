# ADR-01: Mathematical Specification & Cross-Language Parity of the 1D Magnetic Layout Solver

- **Status**: Accepted
- **Owners**: `[SYS-ARCH]`, `[NLE-RUNTIME]`, `[ERGONOMICS]`

## Context
A calendar inspired by Final Cut Pro X must recalculate timeline ripple previews in `< 2 ms` per frame in the browser while producing the exact same deterministic schedule on the Go 1.27 backend when processing multi-device commands or external `.ics`/CalDAV drift. Arbitrary 2D multi-track task lanes create cognitive split-attention (Sweller, 1988) and ambiguous 2D packing behavior.

## Decision
1. **1D Primary Storyline Topology**:
   - Events with `isAllDay == true`, `isTransparent == true`, or `class == "REFERENCE_HEADER"` are routed to `referenceHeaderIds` and excluded from collision math.
   - Blocking anchors (`HARD_LOCKED_ANCHOR`, `SOFT_LOCKED_ANCHOR`) expand by their local transition handles into $[s_i - \text{pre}_i, e_i + \text{post}_i)$, are sorted ascending, and merged into strictly disjoint intervals $B_0, \dots, B_{m-1}$.
2. **Integer Epoch-Minute Arithmetic**:
   - All solver coordinates use integer minutes (`int64` in Go, safe integer `number` in TypeScript). Floating-point timestamps and per-frame `Date` object allocations are prohibited.
3. **Auto-Split vs Jump-Over & Crumb Prevention**:
   - Starting at `cursor = max(dayInPointMin, playheadMin)`, for each storyline clip with remaining duration $r$ and `minViableSliceMin` $m$:
     - If free gap $g \ge r$: schedule $[cursor, cursor + r)$ completely.
     - Else if `splitPolicy == "AUTO_SPLIT"` **and** $g \ge m$ **and** $(r - g) \ge m$: schedule slice $[cursor, cursor + g)$ and carry remainder $r - g$ past the obstacle (both slices/remainders guaranteed $\ge m$, eliminating unusable micro-crumbs).
     - Else: *Jump-Over* the obstacle ($cursor \leftarrow B_{\text{next}}.\text{effEnd}$) without fragmenting the clip.
4. **Non-Punitive End-of-Day Overflow**:
   - Any clip or remainder unable to fit before `dayOutPointMin` transitions deterministically to `overflowPool` in storyline order, setting `cursor = dayOutPointMin` so sequential storyline ordering is preserved.
5. **Golden Test Suite Enforcement**:
   - `specs/magnetic-solver-cases.json` is the single source of truth executed by both `go test` and `vitest` inside `python dev.py test`.
