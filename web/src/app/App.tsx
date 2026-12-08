import { useEffect, useMemo, useReducer, useRef } from "react";
import { renderProportionalTimelineCanvas } from "../adapters/canvas/TimelineCanvasRenderer";
import {
  type StorylineTask,
  applySessionAction,
  createTimelineSession,
  formatTimecodeMin,
} from "../domain/sessionFsm";
import type { Anchor } from "../domain/solver";

const INITIAL_ANCHORS: readonly Anchor[] = [
  {
    id: "release-window",
    class: "REFERENCE_HEADER",
    startMin: 0,
    endMin: 1440,
    preBufferMin: 0,
    postBufferMin: 0,
    isAllDay: true,
    isTransparent: false,
  },
  {
    id: "client-sync",
    class: "HARD_LOCKED_ANCHOR",
    startMin: 630,
    endMin: 690,
    preBufferMin: 10,
    postBufferMin: 5,
    isAllDay: false,
    isTransparent: false,
  },
];

const INITIAL_STORYLINE: readonly StorylineTask[] = [
  {
    id: "arch-spec",
    title: "Dual-Layer Schema & RLS Migration",
    firstFrame: "Open migrations/0001_initial_dual_layer_rls.sql at line 1",
    targetDurationMin: 120,
    minViableSliceMin: 15,
    splitPolicy: "AUTO_SPLIT",
  },
  {
    id: "ics-parser",
    title: "RFC 5545 Read-Only Feed Adapter",
    firstFrame: "Create test fixture sample_readonly.ics",
    targetDurationMin: 90,
    minViableSliceMin: 15,
    splitPolicy: "AUTO_SPLIT",
  },
  {
    id: "canvas-polish",
    title: "Proportional Skimmer & Buffer Handles",
    firstFrame: "Inspect TimelineCanvasRenderer.ts minToX()",
    targetDurationMin: 75,
    minViableSliceMin: 15,
    splitPolicy: "AUTO_SPLIT",
  },
];

export function App() {
  const [state, dispatch] = useReducer(applySessionAction, undefined, () =>
    createTimelineSession({
      dayInPointMin: 540, // 09:00
      dayOutPointMin: 1140, // 19:00
      playheadMin: 540,
      anchors: INITIAL_ANCHORS,
      storyline: INITIAL_STORYLINE,
    }),
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const tasksById = useMemo(() => {
    const map = new Map<string, StorylineTask>();
    for (const item of state.storyline) {
      map.set(item.id, item);
    }
    return map;
  }, [state.storyline]);

  useEffect(() => {
    if (state.mode !== "PLANNING" || canvasRef.current === null) {
      return;
    }
    renderProportionalTimelineCanvas(canvasRef.current, {
      dayInPointMin: state.dayInPointMin,
      dayOutPointMin: state.dayOutPointMin,
      playheadMin: state.playheadMin,
      anchors: state.anchors,
      scheduledSlices: state.layout.scheduledSlices,
      tasksById,
    });
  }, [state, tasksById]);

  const activeSlice = state.layout.scheduledSlices[0];
  const activeTask = activeSlice !== undefined ? tasksById.get(activeSlice.clipId) : undefined;
  const primaryAnchor = state.anchors.find((a) => !a.isAllDay);

  if (state.mode === "EXECUTING" && activeSlice !== undefined && activeTask !== undefined) {
    const elapsedRatio = Math.max(
      0,
      Math.min(1, (state.playheadMin - activeSlice.startMin) / activeSlice.durationMin),
    );
    const barTone = elapsedRatio >= 0.8 ? "#d29922" : elapsedRatio >= 0.5 ? "#388bfd" : "#2ea043";

    return (
      <main style={{ maxWidth: 680, margin: "48px auto", padding: "0 20px" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 12, letterSpacing: 1, color: "#8b949e" }}>
            PLAY MODE (EXECUTING) — TIMELINE HIDDEN
          </span>
          <button
            type="button"
            onClick={() => dispatch({ type: "EXIT_PLAY_MODE" })}
            style={secondaryBtnStyle}
          >
            Return to Edit Mode
          </button>
        </header>

        <section
          style={{
            marginTop: 24,
            padding: 28,
            borderRadius: 12,
            background: "#161b22",
            border: "1px solid #30363d",
          }}
        >
          <div style={{ fontSize: 13, color: "#8b949e" }}>
            Active Window: {formatTimecodeMin(activeSlice.startMin)} –{" "}
            {formatTimecodeMin(activeSlice.endMin)} ({activeSlice.durationMin}m)
          </div>
          <h1 style={{ margin: "8px 0 16px", fontSize: 24 }}>{activeTask.title}</h1>

          <div
            style={{
              padding: "14px 16px",
              borderRadius: 8,
              background: "#0d1117",
              border: "1px solid #238636",
              marginBottom: 20,
            }}
          >
            <div style={{ fontSize: 11, color: "#7ee787", textTransform: "uppercase" }}>
              First Frame (Immediate Physical Step)
            </div>
            <div style={{ marginTop: 4, fontSize: 15 }}>{activeTask.firstFrame}</div>
          </div>

          <div
            aria-label="Silent Spatial Progress"
            style={{
              height: 10,
              borderRadius: 5,
              background: "#0d1117",
              overflow: "hidden",
              marginBottom: 24,
            }}
          >
            <div
              style={{
                width: `${Math.max(6, Math.round(elapsedRatio * 100))}%`,
                height: "100%",
                background: barTone,
              }}
            />
          </div>

          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => dispatch({ type: "PUSH_RIPPLE_15M" })}
              style={primaryBtnStyle}
            >
              +15m Push Ripple
            </button>
            <button
              type="button"
              onClick={() =>
                dispatch({
                  type: "COMPLETE_ACTIVE_EARLY",
                  completedAtMin: Math.max(state.playheadMin, activeSlice.startMin + 5),
                })
              }
              style={secondaryBtnStyle}
            >
              Complete Early (Pull Ripple)
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "MICRO_SLICE_5M" })}
              style={secondaryBtnStyle}
            >
              Micro-Slice 5m (Defer Remainder)
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 1040, margin: "28px auto", padding: "0 20px" }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 18,
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 20 }}>
            Timeline-Calendar — 1D Magnetic Storyline (Edit Mode)
          </h1>
          <div style={{ fontSize: 13, color: "#8b949e", marginTop: 4 }}>
            Day Window: {formatTimecodeMin(state.dayInPointMin)} –{" "}
            {formatTimecodeMin(state.dayOutPointMin)} | Reference Header:{" "}
            {state.layout.referenceHeaderIds.join(", ") || "None"}
          </div>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button
            type="button"
            onClick={() => dispatch({ type: "PUSH_RIPPLE_15M" })}
            style={secondaryBtnStyle}
          >
            +15m Active Block
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: "MICRO_SLICE_5M" })}
            style={secondaryBtnStyle}
          >
            Micro-Slice 5m
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: "ENTER_PLAY_MODE" })}
            style={primaryBtnStyle}
          >
            Enter Play Mode
          </button>
        </div>
      </header>

      <section
        style={{
          padding: 16,
          borderRadius: 10,
          background: "#161b22",
          border: "1px solid #30363d",
        }}
      >
        <canvas
          ref={canvasRef}
          style={{ width: "100%", height: 220, display: "block", borderRadius: 6 }}
        />

        <div
          style={{
            marginTop: 14,
            display: "flex",
            gap: 24,
            alignItems: "center",
            flexWrap: "wrap",
            fontSize: 13,
          }}
        >
          <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span>Playhead Skimmer ({formatTimecodeMin(state.playheadMin)}):</span>
            <input
              type="range"
              min={state.dayInPointMin}
              max={state.dayOutPointMin}
              step={5}
              value={state.playheadMin}
              onChange={(e) =>
                dispatch({ type: "SCRUB_PLAYHEAD", playheadMin: Number(e.target.value) })
              }
            />
          </label>

          {primaryAnchor !== undefined && (
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span>Anchor J-Buffer ({primaryAnchor.preBufferMin}m):</span>
              <input
                type="range"
                min={0}
                max={45}
                step={5}
                value={primaryAnchor.preBufferMin}
                onChange={(e) =>
                  dispatch({
                    type: "ADJUST_ANCHOR_BUFFER",
                    anchorId: primaryAnchor.id,
                    preBufferMin: Number(e.target.value),
                    postBufferMin: primaryAnchor.postBufferMin,
                  })
                }
              />
            </label>
          )}
        </div>
      </section>

      <section
        style={{
          marginTop: 20,
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
          gap: 16,
        }}
      >
        <div
          style={{
            padding: 16,
            borderRadius: 10,
            background: "#161b22",
            border: "1px solid #30363d",
          }}
        >
          <h2 style={{ margin: "0 0 10px", fontSize: 15 }}>Uncut Media Pool</h2>
          {state.mediaPool.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: "#8b949e" }}>
              No deferred segments in Media Pool.
            </p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
              {state.mediaPool.map((item) => (
                <li key={item.id}>
                  {item.title} — {item.durationMin}m uncut
                </li>
              ))}
            </ul>
          )}
        </div>

        <div
          style={{
            padding: 16,
            borderRadius: 10,
            background: "#161b22",
            border: "1px solid #30363d",
          }}
        >
          <h2 style={{ margin: "0 0 10px", fontSize: 15 }}>
            End-of-Day Overflow Pool (Ready for Next Morning)
          </h2>
          {state.layout.overflowPool.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: "#8b949e" }}>
              All storyline blocks fit within {formatTimecodeMin(state.dayOutPointMin)}.
            </p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
              {state.layout.overflowPool.map((ov) => (
                <li key={ov.clipId}>
                  {tasksById.get(ov.clipId)?.title ?? ov.clipId}: {ov.remainingDurationMin}m held
                  neutrally for tomorrow
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </main>
  );
}

const primaryBtnStyle = {
  background: "#238636",
  color: "#ffffff",
  border: "1px solid rgba(240,246,252,0.1)",
  borderRadius: 6,
  padding: "8px 14px",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
} as const;

const secondaryBtnStyle = {
  background: "#21262d",
  color: "#c9d1d9",
  border: "1px solid #30363d",
  borderRadius: 6,
  padding: "8px 14px",
  fontSize: 13,
  cursor: "pointer",
} as const;
