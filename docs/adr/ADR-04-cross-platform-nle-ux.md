# ADR-04: Cross-Platform NLE Ergonomics (Desktop Canvas vs Mobile 1-Thumb) & Edit/Play FSM

- **Status**: Accepted
- **Owners**: `[NLE-RUNTIME]`, `[ERGONOMICS]`, `[UX-CRAFT]`

## Context
Rich timeline editing interfaces risk inducing "meta-procrastination" (spending 30 minutes rearranging blocks instead of executing work) and breaking usability on mobile devices operated one-handed in transit.

## Decision
1. **Explicit Client State Machine (`PLANNING` vs `EXECUTING`)**:
   - **`PLANNING` (Edit Mode)**: Full proportional spatial Canvas 2D timeline with *Past-Dimming Playhead*, *Reference Header*, *Timecode Anchors* with J/L pre/post buffer handles, *1D Primary Magnetic Storyline*, and *Uncut Media Pool / Overflow Drawer*.
   - **`EXECUTING` (Play Mode)**: The timeline grid is hidden. The viewport displays only the active slice, its concrete physical initiation cue (*First Frame*), a silent peripheral spatial progress indicator (subtle tonal shift at 50% and 80%, zero ticking countdown anxiety), and three atomic action controls:
     - `+15m` (*Push Ripple*)
     - `Complete Early` (*Pull Ripple*)
     - `Micro-Slice 5m` (schedules an immediate `5m` initiation slice at playhead and returns remaining duration to `MEDIA_POOL`).
2. **Surface Adaptation Without Grammar Divergence**:
   - **Desktop / Tauri**: Horizontal NLE scrub/skim precision + single-key shortcuts (`Space` toggle Edit/Play, `[` / `]` adjust J/L transition handles, `+` `+15m`, `M` Micro-Slice 5m).
   - **Mobile Responsive / PWA**: Vertical 1-thumb proportional strip with 3 discrete semantic zoom presets (`Focus 2h`, `Workday 8h`, `Full Day`) and bottom-sheet thumb controls.
