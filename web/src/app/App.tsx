import {
  type ChangeEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  type BackendSyncStatus,
  generateUuidV4,
  probeWorkspaceSnapshot,
  syncWorkspaceCommand,
  syncWorkspaceIcsFeed,
} from "../adapters/api/workspaceClient";
import {
  canvasCoordToMinute,
  DESKTOP_CANVAS_CSS_HEIGHT,
  MOBILE_CANVAS_CSS_HEIGHT,
  renderProportionalTimelineCanvas,
} from "../adapters/canvas/TimelineCanvasRenderer";
import { computeDurationMirrorEstimate, type DurationObservation } from "../domain/durationMirror";
import {
  applySessionAction,
  createTimelineSession,
  formatTimecodeMin,
  type MobileZoomPreset,
  resolveVisibleTimeWindow,
  type SessionAction,
  type SessionAnchor,
  type StorylineTask,
  type TimelineSessionState,
} from "../domain/sessionFsm";

const INITIAL_ANCHORS: readonly SessionAnchor[] = [
  {
    id: "release-window",
    title: "Sprint 01 Release Freeze Window",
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
    title: "Architecture & Integration Sync",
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
    firstFrame: "Inspect web/src/domain/icsParser.ts unfoldICSLines()",
    targetDurationMin: 90,
    minViableSliceMin: 15,
    splitPolicy: "AUTO_SPLIT",
  },
  {
    id: "canvas-polish",
    title: "Proportional Skimmer & Buffer Handles",
    firstFrame: "Open TimelineCanvasRenderer.ts renderDesktopHorizontalStrip()",
    targetDurationMin: 75,
    minViableSliceMin: 15,
    splitPolicy: "AUTO_SPLIT",
  },
];

const INITIAL_OBSERVATIONS: readonly DurationObservation[] = [
  {
    taskId: "obs-seed-1",
    title: "PostgreSQL Schema Migration Review",
    plannedDurationMin: 60,
    actualDurationMin: 85,
  },
  {
    taskId: "obs-seed-2",
    title: "RFC 5545 Parser Edge Cases",
    plannedDurationMin: 45,
    actualDurationMin: 65,
  },
];

const INITIAL_SEED_ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Timeline-Calendar//Starter Anchors//EN",
  "BEGIN:VEVENT",
  "UID:release-window",
  "DTSTART;VALUE=DATE:20260316",
  "DTEND;VALUE=DATE:20260317",
  "SUMMARY:Sprint 01 Release Freeze Window",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:client-sync",
  "DTSTART:20260316T103000Z",
  "DTEND:20260316T113000Z",
  "ORGANIZER:mailto:lead@example.com",
  "ATTENDEE:mailto:external@example.org",
  "SUMMARY:Architecture & Integration Sync",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

async function bootstrapRemoteWorkspaceIfFresh(day: string): Promise<boolean> {
  const probe = await probeWorkspaceSnapshot(day);
  if (!probe.ok) {
    return false;
  }
  if (
    probe.data.anchors.length > 0 ||
    probe.data.storyline.length > 0 ||
    probe.data.mediaPool.length > 0
  ) {
    return true;
  }

  const icsRes = await syncWorkspaceIcsFeed(day, INITIAL_SEED_ICS);
  if (!icsRes.ok) {
    return false;
  }

  const bufRes = await syncWorkspaceCommand(day, {
    commandId: "seed-buf-client-sync",
    type: "ADJUST_ANCHOR_BUFFER",
    anchorId: "client-sync",
    preBufferMin: 10,
    postBufferMin: 5,
  });
  if (!bufRes.ok) {
    return false;
  }

  for (const item of INITIAL_STORYLINE) {
    const addRes = await syncWorkspaceCommand(day, {
      commandId: `seed-add-${item.id}`,
      type: "ADD_POOL_ITEM",
      itemId: item.id,
      title: item.title,
      firstFrame: item.firstFrame,
      durationMin: item.targetDurationMin,
    });
    if (!addRes.ok) {
      return false;
    }
    const schedRes = await syncWorkspaceCommand(day, {
      commandId: `seed-sched-${item.id}`,
      type: "SCHEDULE_POOL_ITEM",
      poolItemId: item.id,
      minViableSliceMin: item.minViableSliceMin,
      splitPolicy: item.splitPolicy,
    });
    if (!schedRes.ok) {
      return false;
    }
  }
  return true;
}

// Module-level promise deduplicates StrictMode double-mount probes cleanly.
let initialBootstrapPromise: Promise<boolean> | null = null;

const SAMPLE_READONLY_ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Timeline-Calendar//Read-Only Sample Feed//EN",
  "BEGIN:VEVENT",
  "UID:q1-roadmap-banner@example.com",
  "DTSTART;VALUE=DATE:20260316",
  "DTEND;VALUE=DATE:20260317",
  "SUMMARY:Q1 Platform Milestone Day",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:design-review-sync@example.com",
  "DTSTART:20260316T140000Z",
  "DTEND:20260316T144500Z",
  "ORGANIZER:mailto:lead@example.com",
  "ATTENDEE:mailto:lead@example.com",
  "ATTENDEE:mailto:reviewer@example.com",
  "SUMMARY:External Partner API",
  "  Contract Sync",
  "DESCRIPTION:Locked external meeting imported from read-only feed.",
  "END:VEVENT",
  "BEGIN:VTODO",
  "UID:todo-verify-rls@example.com",
  "SUMMARY:Verify Tenant RLS Isolation Queries",
  "DESCRIPTION:Run EXPLAIN ANALYZE on app.current_tenant_id policy\\nConfirm FORCE ROW LEVEL SECURITY",
  "DURATION:PT40M",
  "END:VTODO",
  "BEGIN:VTODO",
  "UID:todo-audit-spdx@example.com",
  "SUMMARY:Audit Permissive Dependency Tree",
  "DURATION:PT25M",
  "END:VTODO",
  "END:VCALENDAR",
].join("\r\n");

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

export interface AppProps {
  readonly initialState?: TimelineSessionState;
}

export function App({ initialState }: AppProps = {}) {
  const [state, rawDispatch] = useReducer(
    applySessionAction,
    initialState,
    (providedInitial) =>
      providedInitial ??
      createTimelineSession({
        dayDate: "2026-03-16",
        dayInPointMin: 540, // 09:00
        dayOutPointMin: 1140, // 19:00
        playheadMin: 540,
        anchors: INITIAL_ANCHORS,
        storyline: INITIAL_STORYLINE,
        durationObservations: INITIAL_OBSERVATIONS,
      }),
  );

  const [syncStatus, setSyncStatus] = useState<BackendSyncStatus>("LOCAL_FIRST");
  const backendReachableRef = useRef<boolean>(false);

  const [draftTitle, setDraftTitle] = useState<string>("");
  const [draftFirstFrame, setDraftFirstFrame] = useState<string>("");
  const [draftDurationMin, setDraftDurationMin] = useState<number>(45);
  const [selectedAnchorId, setSelectedAnchorId] = useState<string>("client-sync");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isScrubbingRef = useRef<boolean>(false);

  // Non-blocking background probe & starter seed on initial mount; degrades silently to local-first offline mode.
  useEffect(() => {
    let active = true;
    if (initialBootstrapPromise === null) {
      initialBootstrapPromise = bootstrapRemoteWorkspaceIfFresh("2026-03-16");
    }
    void initialBootstrapPromise.then((ok) => {
      if (!ok) {
        initialBootstrapPromise = null;
      }
      backendReachableRef.current = ok;
      if (active) {
        setSyncStatus(ok ? "SYNCED" : "LOCAL_FIRST");
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const dispatch = useCallback(
    (action: SessionAction) => {
      // Optimistic < 1ms local FSM update (never blocks on network I/O)
      rawDispatch(action);

      if (!backendReachableRef.current) {
        return;
      }

      const day = state.dayDate;
      if (action.type === "IMPORT_ICS_TEXT") {
        setSyncStatus("SYNCING");
        void syncWorkspaceIcsFeed(day, action.rawIcs).then((res) => {
          backendReachableRef.current = res.ok || !res.offline;
          setSyncStatus(res.ok ? "SYNCED" : "LOCAL_FIRST");
        });
        return;
      }

      const commandId = generateUuidV4();
      const mappedCommand =
        action.type === "ADD_MEDIA_POOL_ITEM"
          ? ({
              commandId,
              type: "ADD_POOL_ITEM",
              itemId: action.id ?? `pool-${commandId}`,
              title: action.title,
              firstFrame: action.firstFrame,
              durationMin: action.durationMin,
            } as const)
          : action.type === "SCHEDULE_POOL_ITEM"
            ? ({
                commandId,
                type: "SCHEDULE_POOL_ITEM",
                poolItemId: action.poolItemId,
              } as const)
            : action.type === "RETURN_CLIP_TO_POOL"
              ? ({
                  commandId,
                  type: "UNSCHEDULE_TO_POOL",
                  clipId: action.clipId,
                } as const)
              : action.type === "PUSH_RIPPLE_15M"
                ? ({ commandId, type: "PUSH_RIPPLE_15M" } as const)
                : action.type === "COMPLETE_ACTIVE_EARLY"
                  ? ({
                      commandId,
                      type: "COMPLETE_ACTIVE_EARLY",
                      completedAtMin: action.completedAtMin,
                    } as const)
                  : action.type === "MICRO_SLICE_5M"
                    ? ({ commandId, type: "MICRO_SLICE_5M" } as const)
                    : action.type === "TOGGLE_CLIP_SPLIT_POLICY"
                      ? (() => {
                          const clip = state.storyline.find((c) => c.id === action.clipId);
                          if (clip === undefined) {
                            return null;
                          }
                          return {
                            commandId,
                            type: "SET_SPLIT_POLICY",
                            clipId: action.clipId,
                            splitPolicy:
                              clip.splitPolicy === "AUTO_SPLIT" ? "JUMP_OVER" : "AUTO_SPLIT",
                          } as const;
                        })()
                      : action.type === "ADJUST_ANCHOR_BUFFER"
                        ? ({
                            commandId,
                            type: "ADJUST_ANCHOR_BUFFER",
                            anchorId: action.anchorId,
                            preBufferMin: action.preBufferMin,
                            postBufferMin: action.postBufferMin,
                          } as const)
                        : action.type === "SCRUB_PLAYHEAD"
                          ? ({
                              commandId,
                              type: "SCRUB_PLAYHEAD",
                              playheadMin: action.playheadMin,
                            } as const)
                          : null;

      if (mappedCommand !== null) {
        setSyncStatus("SYNCING");
        void syncWorkspaceCommand(day, mappedCommand).then((res) => {
          backendReachableRef.current = res.ok || !res.offline;
          setSyncStatus(res.ok ? "SYNCED" : "LOCAL_FIRST");
        });
      }
    },
    [state.dayDate, state.storyline],
  );

  // Desktop NLE Keyboard Shortcuts (disabled when focus is inside INPUT/TEXTAREA/SELECT)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isEditableKeyboardTarget(event.target)) {
        return;
      }

      const mod = event.ctrlKey || event.metaKey;
      if (mod && !event.altKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          dispatch({ type: "REDO" });
        } else {
          dispatch({ type: "UNDO" });
        }
        return;
      }

      if (mod || event.altKey) {
        return;
      }

      if (event.code === "Space" || event.key === " ") {
        event.preventDefault();
        if (state.mode === "PLANNING") {
          dispatch({ type: "ENTER_PLAY_MODE" });
        } else {
          dispatch({ type: "EXIT_PLAY_MODE" });
        }
        return;
      }

      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        dispatch({ type: "PUSH_RIPPLE_15M" });
        return;
      }

      if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        dispatch({ type: "MICRO_SLICE_5M" });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dispatch, state.mode]);

  const tasksById = useMemo(() => {
    const map = new Map<string, StorylineTask>();
    for (const item of state.storyline) {
      map.set(item.id, item);
    }
    return map;
  }, [state.storyline]);

  const slicesByClipId = useMemo(() => {
    const grouped = new Map<string, string[]>();
    for (const sl of state.layout.scheduledSlices) {
      const label = `${formatTimecodeMin(sl.startMin)}–${formatTimecodeMin(sl.endMin)} (${sl.durationMin}m)`;
      const list = grouped.get(sl.clipId);
      if (list !== undefined) {
        list.push(label);
      } else {
        grouped.set(sl.clipId, [label]);
      }
    }
    return grouped;
  }, [state.layout.scheduledSlices]);

  const drawCanvas = useCallback(() => {
    if (state.mode !== "PLANNING" || canvasRef.current === null) {
      return;
    }
    renderProportionalTimelineCanvas(canvasRef.current, {
      dayInPointMin: state.dayInPointMin,
      dayOutPointMin: state.dayOutPointMin,
      playheadMin: state.playheadMin,
      anchors: state.anchors,
      scheduledSlices: state.layout.scheduledSlices,
      ghostSlices: state.ghostSlices,
      tasksById,
      viewLayout: state.viewLayout,
      mobileZoom: state.mobileZoom,
    });
  }, [state, tasksById]);

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (state.mode !== "PLANNING" || canvas === null || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      drawCanvas();
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
    };
  }, [drawCanvas, state.mode, state.viewLayout]);

  const scrubFromPointerEvent = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>): void => {
      const canvas = canvasRef.current;
      if (canvas === null) {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      const cssHeight =
        state.viewLayout === "MOBILE_VERTICAL"
          ? MOBILE_CANVAS_CSS_HEIGHT
          : DESKTOP_CANVAS_CSS_HEIGHT;
      const targetMin = canvasCoordToMinute({
        offsetX,
        offsetY,
        cssWidth: rect.width || canvas.clientWidth,
        cssHeight,
        dayInPointMin: state.dayInPointMin,
        dayOutPointMin: state.dayOutPointMin,
        playheadMin: state.playheadMin,
        viewLayout: state.viewLayout,
        mobileZoom: state.mobileZoom,
        snapStepMin: 5,
      });
      if (targetMin !== state.playheadMin) {
        dispatch({ type: "SCRUB_PLAYHEAD", playheadMin: targetMin });
      }
    },
    [
      dispatch,
      state.dayInPointMin,
      state.dayOutPointMin,
      state.mobileZoom,
      state.playheadMin,
      state.viewLayout,
    ],
  );

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    isScrubbingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    scrubFromPointerEvent(event);
  };

  const handleCanvasPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!isScrubbingRef.current) {
      return;
    }
    scrubFromPointerEvent(event);
  };

  const handleCanvasPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!isScrubbingRef.current) {
      return;
    }
    isScrubbingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleAddMediaPoolItem = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (draftTitle.trim().length === 0) {
      return;
    }
    dispatch({
      type: "ADD_MEDIA_POOL_ITEM",
      id: `pool-${generateUuidV4()}`,
      title: draftTitle,
      firstFrame: draftFirstFrame,
      durationMin: draftDurationMin,
    });
    setDraftTitle("");
    setDraftFirstFrame("");
  };

  const handleIcsFileSelected = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (file === undefined) {
      return;
    }
    void file.text().then((rawIcs) => {
      dispatch({ type: "IMPORT_ICS_TEXT", rawIcs });
    });
    event.target.value = "";
  };

  const durationMirrorEstimate = useMemo(
    () => computeDurationMirrorEstimate(draftTitle, state.durationObservations),
    [draftTitle, state.durationObservations],
  );

  const timedAnchors = useMemo(
    () =>
      state.anchors.filter(
        (anc) => !anc.isAllDay && !anc.isTransparent && anc.class !== "REFERENCE_HEADER",
      ),
    [state.anchors],
  );

  const activeAnchor = timedAnchors.find((anc) => anc.id === selectedAnchorId) ?? timedAnchors[0];

  const activeSlice = state.layout.scheduledSlices[0];
  const activeTask = activeSlice !== undefined ? tasksById.get(activeSlice.clipId) : undefined;

  // =========================================================================
  // PLAY MODE (EXECUTING): Strict Surface Isolation
  // Timeline Canvas & all editing/import/pool/zoom controls are completely hidden.
  // =========================================================================
  if (state.mode === "EXECUTING" && activeSlice !== undefined && activeTask !== undefined) {
    const elapsedRatio = Math.max(
      0,
      Math.min(1, (state.playheadMin - activeSlice.startMin) / activeSlice.durationMin),
    );
    const barTone = elapsedRatio >= 0.8 ? "#d29922" : elapsedRatio >= 0.5 ? "#388bfd" : "#2ea043";

    return (
      <main style={{ maxWidth: 680, margin: "48px auto", padding: "0 20px" }}>
        <header
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 12, letterSpacing: 1, color: "#8b949e" }}>
            PLAY MODE (EXECUTING) — TIMELINE HIDDEN
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              disabled={!state.canUndo}
              onClick={() => dispatch({ type: "UNDO" })}
              style={state.canUndo ? secondaryBtnStyle : disabledBtnStyle}
            >
              Undo
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "EXIT_PLAY_MODE" })}
              style={secondaryBtnStyle}
            >
              Return to Edit Mode
            </button>
          </div>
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
            role="progressbar"
            aria-label="Silent Spatial Progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(elapsedRatio * 100)}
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
              Micro-Slice 5m
            </button>
          </div>
        </section>
      </main>
    );
  }

  // =========================================================================
  // EDIT MODE (PLANNING): Full NLE Spatial Assembly Workspace
  // =========================================================================
  const isMobileVertical = state.viewLayout === "MOBILE_VERTICAL";
  const visibleWindow = resolveVisibleTimeWindow({
    dayInPointMin: state.dayInPointMin,
    dayOutPointMin: state.dayOutPointMin,
    playheadMin: state.playheadMin,
    viewLayout: state.viewLayout,
    mobileZoom: state.mobileZoom,
  });

  const referenceBannerTitles = state.anchors
    .filter((anc) => anc.isAllDay || anc.isTransparent || anc.class === "REFERENCE_HEADER")
    .map((anc) => anc.title ?? anc.id);

  return (
    <main
      style={{
        maxWidth: isMobileVertical ? 520 : 1120,
        margin: "24px auto",
        padding: "0 18px 40px",
      }}
    >
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          marginBottom: 16,
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h1 style={{ margin: 0, fontSize: 20 }}>
              Timeline-Calendar — 1D Magnetic Storyline (Edit Mode)
            </h1>
            <span
              style={{
                fontSize: 11,
                padding: "2px 8px",
                borderRadius: 999,
                background: syncStatus === "SYNCED" ? "#163020" : "#1c2430",
                border: "1px solid #30363d",
                color: syncStatus === "SYNCED" ? "#7ee787" : "#9fb1c6",
              }}
            >
              {syncStatus === "SYNCED"
                ? "Encrypted Workspace Synced"
                : syncStatus === "SYNCING"
                  ? "Background Sync..."
                  : "Offline-First Local Engine"}
            </span>
          </div>
          <div style={{ fontSize: 13, color: "#8b949e", marginTop: 4 }}>
            Day {state.dayDate} ({formatTimecodeMin(state.dayInPointMin)} –{" "}
            {formatTimecodeMin(state.dayOutPointMin)}) | Reference Header:{" "}
            {referenceBannerTitles.join(", ") || "None"}
          </div>
          <div style={{ fontSize: 11, color: "#6e7681", marginTop: 3 }}>
            Shortcuts: [Space] Play/Edit • [Ctrl/Cmd+Z] Undo • [Ctrl/Cmd+Shift+Z] Redo • [+] +15m •
            [M] Micro-Slice 5m
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            disabled={!state.canUndo}
            onClick={() => dispatch({ type: "UNDO" })}
            style={state.canUndo ? secondaryBtnStyle : disabledBtnStyle}
            title="Undo last timeline action (Ctrl/Cmd+Z)"
          >
            Undo
          </button>
          <button
            type="button"
            disabled={!state.canRedo}
            onClick={() => dispatch({ type: "REDO" })}
            style={state.canRedo ? secondaryBtnStyle : disabledBtnStyle}
            title="Redo timeline action (Ctrl/Cmd+Shift+Z)"
          >
            Redo
          </button>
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
            disabled={state.layout.scheduledSlices.length === 0}
            onClick={() => dispatch({ type: "ENTER_PLAY_MODE" })}
            style={state.layout.scheduledSlices.length > 0 ? primaryBtnStyle : disabledBtnStyle}
          >
            Enter Play Mode
          </button>
        </div>
      </header>

      {/* Surface Orientation Switch + Zero-Modal RFC 5545 .ics Import Bar */}
      <section
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          padding: "10px 14px",
          marginBottom: 14,
          borderRadius: 10,
          background: "#161b22",
          border: "1px solid #30363d",
        }}
      >
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: "#8b949e" }}>Surface:</span>
          <button
            type="button"
            onClick={() => dispatch({ type: "SET_VIEW_LAYOUT", viewLayout: "DESKTOP_HORIZONTAL" })}
            style={!isMobileVertical ? activeChipBtnStyle : secondaryBtnStyle}
          >
            Desktop Horizontal NLE
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: "SET_VIEW_LAYOUT", viewLayout: "MOBILE_VERTICAL" })}
            style={isMobileVertical ? activeChipBtnStyle : secondaryBtnStyle}
          >
            Mobile 1-Thumb Vertical
          </button>

          {isMobileVertical && (
            <div style={{ display: "flex", gap: 6, alignItems: "center", marginLeft: 4 }}>
              <span style={{ fontSize: 12, color: "#8b949e" }}>Zoom:</span>
              {(
                [
                  { preset: "FOCUS_2H", label: "Focus 2h" },
                  { preset: "WORKDAY_8H", label: "Workday 8h" },
                  { preset: "FULL_DAY", label: "Full Day" },
                ] as const satisfies readonly {
                  readonly preset: MobileZoomPreset;
                  readonly label: string;
                }[]
              ).map(({ preset, label }) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => dispatch({ type: "SET_MOBILE_ZOOM", mobileZoom: preset })}
                  style={state.mobileZoom === preset ? activeChipBtnStyle : secondaryBtnStyle}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".ics,text/calendar"
            onChange={handleIcsFileSelected}
            style={{ display: "none" }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            style={secondaryBtnStyle}
          >
            Import .ics File
          </button>
          <button
            type="button"
            onClick={() =>
              dispatch({
                type: "IMPORT_ICS_TEXT",
                rawIcs: SAMPLE_READONLY_ICS,
                targetDate: "2026-03-16",
              })
            }
            style={secondaryBtnStyle}
          >
            Load Sample .ics Feed
          </button>
        </div>
      </section>

      {/* Proportional Spatial Canvas 2D */}
      <section
        style={{
          padding: 16,
          borderRadius: 10,
          background: "#161b22",
          border: "1px solid #30363d",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
            fontSize: 12,
            color: "#8b949e",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <span>
            {isMobileVertical
              ? `1-Thumb Vertical Window: ${formatTimecodeMin(visibleWindow.windowStartMin)} – ${formatTimecodeMin(visibleWindow.windowEndMin)} (drag vertically to skim playhead)`
              : "1D Proportional Spatial Timeline (click or drag across ruler/tracks to skim playhead)"}
          </span>
          {state.ghostPreviewClipId !== null && (
            <span style={{ color: "#a5d6ff" }}>
              {state.ghostOverflowItem !== null && state.ghostSlices.length === 0
                ? `Inline Preview: Alternate policy moves ${state.ghostOverflowItem.remainingDurationMin}m to End-of-Day Overflow`
                : "Inline Ghost Preview: Dashed outline shows alternate Split Policy placement"}
            </span>
          )}
        </div>

        <canvas
          ref={canvasRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          style={{
            width: "100%",
            height: isMobileVertical ? MOBILE_CANVAS_CSS_HEIGHT : DESKTOP_CANVAS_CSS_HEIGHT,
            display: "block",
            borderRadius: 6,
            touchAction: "none",
            cursor: isMobileVertical ? "ns-resize" : "ew-resize",
          }}
        />

        <div
          style={{
            marginTop: 14,
            display: "flex",
            gap: 20,
            alignItems: "center",
            flexWrap: "wrap",
            fontSize: 13,
          }}
        >
          <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span>Playhead ({formatTimecodeMin(state.playheadMin)}):</span>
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

          {activeAnchor !== undefined && (
            <>
              {timedAnchors.length > 1 && (
                <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span>Anchor:</span>
                  <select
                    value={activeAnchor.id}
                    onChange={(e) => setSelectedAnchorId(e.target.value)}
                    style={inputFieldStyle}
                  >
                    {timedAnchors.map((anc) => (
                      <option key={anc.id} value={anc.id}>
                        {anc.title ?? anc.id} ({formatTimecodeMin(anc.startMin)}–
                        {formatTimecodeMin(anc.endMin)})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span>J-Buffer Pre ({activeAnchor.preBufferMin}m):</span>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={activeAnchor.preBufferMin}
                  onChange={(e) =>
                    dispatch({
                      type: "ADJUST_ANCHOR_BUFFER",
                      anchorId: activeAnchor.id,
                      preBufferMin: Number(e.target.value),
                      postBufferMin: activeAnchor.postBufferMin,
                    })
                  }
                />
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span>L-Buffer Post ({activeAnchor.postBufferMin}m):</span>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={activeAnchor.postBufferMin}
                  onChange={(e) =>
                    dispatch({
                      type: "ADJUST_ANCHOR_BUFFER",
                      anchorId: activeAnchor.id,
                      preBufferMin: activeAnchor.preBufferMin,
                      postBufferMin: Number(e.target.value),
                    })
                  }
                />
              </label>
            </>
          )}
        </div>
      </section>

      {/* 1D Storyline Clips Inspector (Split Policy Toggle + Inline Hover Ghost Preview + Return to Pool) */}
      <section
        style={{
          marginTop: 18,
          padding: 16,
          borderRadius: 10,
          background: "#161b22",
          border: "1px solid #30363d",
        }}
      >
        <h2 style={{ margin: "0 0 12px", fontSize: 15 }}>
          1D Primary Magnetic Storyline ({state.storyline.length} blocks)
        </h2>
        {state.storyline.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "#8b949e" }}>
            Storyline is clear. Promote an item from the Uncut Media Pool below to assemble your
            sequence.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {state.storyline.map((clip, index) => {
              const scheduledWindows = slicesByClipId.get(clip.id) ?? [];
              const policyLabel = clip.splitPolicy === "AUTO_SPLIT" ? "Auto-Split" : "Jump-Over";
              const alternateLabel = clip.splitPolicy === "AUTO_SPLIT" ? "Jump-Over" : "Auto-Split";

              return (
                <div
                  key={clip.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    flexWrap: "wrap",
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "#0d1117",
                    border:
                      state.ghostPreviewClipId === clip.id
                        ? "1px solid #79c0ff"
                        : "1px solid #262c36",
                  }}
                >
                  <div style={{ minWidth: 220, flex: 1 }}>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>
                      {index + 1}. {clip.title}{" "}
                      <span style={{ fontWeight: 400, color: "#8b949e" }}>
                        ({clip.targetDurationMin}m)
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: "#8b949e", marginTop: 2 }}>
                      First Frame: {clip.firstFrame}
                    </div>
                    <div style={{ fontSize: 12, color: "#79c0ff", marginTop: 3 }}>
                      {scheduledWindows.length > 0
                        ? `Scheduled: ${scheduledWindows.join(" + ")}`
                        : "Held in End-of-Day Overflow Pool"}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onPointerEnter={() =>
                        dispatch({ type: "SET_GHOST_PREVIEW_CLIP", clipId: clip.id })
                      }
                      onPointerLeave={() =>
                        dispatch({ type: "SET_GHOST_PREVIEW_CLIP", clipId: null })
                      }
                      onFocus={() => dispatch({ type: "SET_GHOST_PREVIEW_CLIP", clipId: clip.id })}
                      onBlur={() => dispatch({ type: "SET_GHOST_PREVIEW_CLIP", clipId: null })}
                      onClick={() =>
                        dispatch({ type: "TOGGLE_CLIP_SPLIT_POLICY", clipId: clip.id })
                      }
                      style={secondaryBtnStyle}
                      title={`Hover to preview ${alternateLabel} inline on 1D Storyline; click to toggle`}
                    >
                      Policy: {policyLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: "RETURN_CLIP_TO_POOL", clipId: clip.id })}
                      style={secondaryBtnStyle}
                    >
                      Return to Pool
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom Assembly Grid: Uncut Media Pool Creator + Non-Punitive Overflow Drawer */}
      <section
        style={{
          marginTop: 18,
          display: "grid",
          gridTemplateColumns: isMobileVertical ? "1fr" : "repeat(auto-fit, minmax(320px, 1fr))",
          gap: 16,
        }}
      >
        {/* Uncut Media Pool & Task Creator with Live Empirical Duration Mirror */}
        <div
          style={{
            padding: 16,
            borderRadius: 10,
            background: "#161b22",
            border: "1px solid #30363d",
          }}
        >
          <h2 style={{ margin: "0 0 12px", fontSize: 15 }}>Uncut Media Pool</h2>

          <form
            onSubmit={handleAddMediaPoolItem}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              paddingBottom: 14,
              marginBottom: 14,
              borderBottom: "1px solid #262c36",
            }}
          >
            <input
              type="text"
              placeholder="Block title (e.g., Schema Migration Check)"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              style={inputFieldStyle}
              aria-label="New block title"
            />
            <input
              type="text"
              placeholder="First Frame (concrete first physical step)"
              value={draftFirstFrame}
              onChange={(e) => setDraftFirstFrame(e.target.value)}
              style={inputFieldStyle}
              aria-label="First Frame physical step"
            />
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                <span>Target Duration (min):</span>
                <input
                  type="number"
                  min={5}
                  max={480}
                  step={5}
                  value={draftDurationMin}
                  onChange={(e) => setDraftDurationMin(Number(e.target.value) || 30)}
                  style={{ ...inputFieldStyle, width: 76 }}
                />
              </label>
              <button type="submit" style={primaryBtnStyle}>
                Add to Media Pool
              </button>
            </div>

            {durationMirrorEstimate !== undefined && (
              <div
                style={{
                  marginTop: 4,
                  padding: "8px 10px",
                  borderRadius: 6,
                  background: "#121d2b",
                  border: "1px solid #2a4668",
                  fontSize: 12,
                  color: "#a5d6ff",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <span>{durationMirrorEstimate.advisoryText}</span>
                <button
                  type="button"
                  onClick={() => setDraftDurationMin(durationMirrorEstimate.observedAverageMin)}
                  style={{
                    ...secondaryBtnStyle,
                    padding: "3px 8px",
                    fontSize: 11,
                  }}
                >
                  Apply {durationMirrorEstimate.observedAverageMin}m
                </button>
              </div>
            )}
          </form>

          {state.mediaPool.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: "#8b949e" }}>
              No uncut blocks waiting in Media Pool.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {state.mediaPool.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    padding: "8px 10px",
                    borderRadius: 6,
                    background: "#0d1117",
                    border: "1px solid #262c36",
                  }}
                >
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {item.title}{" "}
                      <span style={{ fontWeight: 400, color: "#8b949e" }}>
                        — {item.durationMin}m
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: "#8b949e", marginTop: 2 }}>
                      First Frame: {item.firstFrame}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: "SCHEDULE_POOL_ITEM", poolItemId: item.id })}
                    style={secondaryBtnStyle}
                  >
                    Schedule
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Non-Punitive End-of-Day Overflow Pool */}
        <div
          style={{
            padding: 16,
            borderRadius: 10,
            background: "#161b22",
            border: "1px solid #30363d",
          }}
        >
          <h2 style={{ margin: "0 0 10px", fontSize: 15 }}>
            End-of-Day Overflow Pool (Held for Next Morning Assembly)
          </h2>
          {state.layout.overflowPool.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: "#8b949e" }}>
              All storyline blocks fit within {formatTimecodeMin(state.dayOutPointMin)}.
            </p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
              {state.layout.overflowPool.map((ov) => (
                <li key={ov.clipId} style={{ color: "#c9d1d9" }}>
                  <strong>{tasksById.get(ov.clipId)?.title ?? ov.clipId}</strong>:{" "}
                  {ov.remainingDurationMin}m held neutrally for next morning assembly
                  {ov.hadPartialSchedule ? " (remaining slice)" : ""}
                </li>
              ))}
            </ul>
          )}

          {state.lastImportWarnings.length > 0 && (
            <div
              style={{
                marginTop: 14,
                padding: "8px 10px",
                borderRadius: 6,
                background: "#0d1117",
                border: "1px solid #30363d",
                fontSize: 12,
                color: "#8b949e",
              }}
            >
              Feed Notes: {state.lastImportWarnings.join(" | ")}
            </div>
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
  padding: "7px 13px",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
} as const;

const secondaryBtnStyle = {
  background: "#21262d",
  color: "#c9d1d9",
  border: "1px solid #30363d",
  borderRadius: 6,
  padding: "7px 13px",
  fontSize: 13,
  cursor: "pointer",
} as const;

const activeChipBtnStyle = {
  background: "#1f6feb",
  color: "#ffffff",
  border: "1px solid #58a6ff",
  borderRadius: 6,
  padding: "7px 13px",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
} as const;

const disabledBtnStyle = {
  background: "#161b22",
  color: "#484f58",
  border: "1px solid #21262d",
  borderRadius: 6,
  padding: "7px 13px",
  fontSize: 13,
  cursor: "not-allowed",
} as const;

const inputFieldStyle = {
  background: "#0d1117",
  color: "#e6edf3",
  border: "1px solid #30363d",
  borderRadius: 6,
  padding: "7px 10px",
  fontSize: 13,
} as const;
