import {
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  type BackendSyncStatus,
  fetchRemoteCalendar,
  generateUuidV4,
  pushCalendarMutation,
} from "../adapters/api/calendarClient";
import {
  canvasXToMinute,
  computePanoramicBounds,
  type DraftEventPreview,
  hitTestHorizontalCalendarCanvas,
  renderCalendarNavigatorMinimap,
  renderHorizontalCalendarCanvas,
} from "../adapters/canvas/HorizontalCalendarCanvas";
import { serializeCalendarToIcs } from "../domain/calendarIcs";
import {
  type CalendarEvent,
  expandEventsInWindow,
  type NleToolMode,
  type RecurrenceFreq,
} from "../domain/calendarModel";
import {
  adaptiveSnapStepMin,
  applyCalendarAction,
  type CalendarSessionAction,
  type CalendarSessionState,
  createCalendarSession,
  MAX_VIEWPORT_SPAN_MIN,
  MIN_VIEWPORT_SPAN_MIN,
} from "../domain/calendarSession";
import {
  civilDateTimeToMin,
  daysFromCivil,
  formatDurationBadgeItalian,
  formatEventTimeRangeItalian,
  formatVisibleRangeHeaderItalian,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  MINUTES_PER_WEEK,
  minToIsoDateAndTime,
  parseIsoDateAndTimeToMin,
} from "../domain/civilTime";
import { computeMultiTrackGeometry, snapTimelineMinute } from "../domain/trackLayout";

const TRACK_SIDEBAR_WIDTH_PX = 224;
const INSPECTOR_WIDTH_PX = 324;
const MINIMAP_HEIGHT_PX = 34;

const ZOOM_PRESETS: readonly { readonly label: string; readonly spanMin: number }[] = [
  { label: "6h", spanMin: 6 * MINUTES_PER_HOUR },
  { label: "Giorno", spanMin: MINUTES_PER_DAY },
  { label: "3 Giorni", spanMin: 3 * MINUTES_PER_DAY },
  { label: "Settimana", spanMin: MINUTES_PER_WEEK },
  { label: "2 Sett", spanMin: 14 * MINUTES_PER_DAY },
  { label: "Mese", spanMin: 30 * MINUTES_PER_DAY },
];

type PointerInteraction =
  | { readonly kind: "NONE" }
  | {
      readonly kind: "PAN";
      readonly startClientX: number;
      readonly initialViewportStartMin: number;
    }
  | {
      readonly kind: "MINIMAP_DRAG";
      readonly mode: "MOVE" | "RESIZE_LEFT" | "RESIZE_RIGHT";
      readonly startClientX: number;
      readonly initialStartMin: number;
      readonly initialEndMin: number;
      readonly panoSpanMin: number;
      readonly minimapWidth: number;
    }
  | {
      readonly kind: "MOVE_CLIP";
      readonly eventId: string;
      readonly isAllDay: boolean;
      readonly durationMin: number;
      readonly grabOffsetMin: number;
      readonly startClientX: number;
      readonly hasMoved: boolean;
    }
  | {
      readonly kind: "TRIM_START";
      readonly eventId: string;
      readonly isAllDay: boolean;
      readonly fixedEndMin: number;
    }
  | {
      readonly kind: "TRIM_END";
      readonly eventId: string;
      readonly isAllDay: boolean;
      readonly fixedStartMin: number;
    }
  | {
      readonly kind: "CREATE_DRAFT";
      readonly trackId: string;
      readonly trackColor: string;
      readonly isAllDay: boolean;
      readonly anchorMin: number;
      readonly startClientX: number;
      readonly isDragging: boolean;
    };

function readCurrentWallClock(): {
  readonly todayDayIndex: number;
  readonly nowEpochMin: number;
} {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const hh = now.getHours();
  const mm = now.getMinutes();
  return {
    todayDayIndex: daysFromCivil(y, m, d),
    nowEpochMin: civilDateTimeToMin(y, m, d, hh, mm),
  };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function spanToLogSlider(spanMin: number): number {
  const minLog = Math.log(MIN_VIEWPORT_SPAN_MIN);
  const maxLog = Math.log(MAX_VIEWPORT_SPAN_MIN);
  const clamped = Math.max(MIN_VIEWPORT_SPAN_MIN, Math.min(MAX_VIEWPORT_SPAN_MIN, spanMin));
  return Math.round(((Math.log(clamped) - minLog) / (maxLog - minLog)) * 1000);
}

function logSliderToSpan(sliderVal: number): number {
  const minLog = Math.log(MIN_VIEWPORT_SPAN_MIN);
  const maxLog = Math.log(MAX_VIEWPORT_SPAN_MIN);
  const ratio = Math.max(0, Math.min(1, sliderVal / 1000));
  return Math.round(Math.exp(minLog + ratio * (maxLog - minLog)));
}

let bootstrapInFlight: Promise<
  | { readonly ok: true; readonly state: Pick<CalendarSessionState, "tracks" | "events"> }
  | { readonly ok: false }
> | null = null;

export interface AppProps {
  readonly initialState?: CalendarSessionState;
}

export function App({ initialState }: AppProps = {}) {
  const [state, rawDispatch] = useReducer(
    applyCalendarAction,
    initialState,
    (provided) => provided ?? createCalendarSession(readCurrentWallClock()),
  );

  const stateRef = useRef(state);
  stateRef.current = state;

  const [syncStatus, setSyncStatus] = useState<BackendSyncStatus>("LOCAL_FIRST");
  const backendReadyRef = useRef<boolean>(false);

  const [scrollTopPx, setScrollTopPx] = useState<number>(0);
  const [canvasSize, setCanvasSize] = useState<{ readonly w: number; readonly h: number }>({
    w: 1024,
    h: 620,
  });
  const [minimapWidth, setMinimapWidth] = useState<number>(1024);

  const [skimmerMin, setSkimmerMin] = useState<number | null>(null);
  const [hoveredInstanceId, setHoveredInstanceId] = useState<string | null>(null);
  const [activeSnapEdgeMin, setActiveSnapEdgeMin] = useState<number | null>(null);
  const [bladePreview, setBladePreview] = useState<{
    readonly instanceId: string;
    readonly cutMin: number;
  } | null>(null);
  const [draftPreview, setDraftPreview] = useState<DraftEventPreview | null>(null);
  const [liveHUDLabel, setLiveHUDLabel] = useState<string | null>(null);
  const [canvasCursor, setCanvasCursor] = useState<string>("default");

  const [isAddingTrack, setIsAddingTrack] = useState<boolean>(false);
  const [newTrackName, setNewTrackName] = useState<string>("");

  const mainCanvasContainerRef = useRef<HTMLDivElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapContainerRef = useRef<HTMLDivElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackSidebarScrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inspectorTitleRef = useRef<HTMLInputElement | null>(null);
  const focusTitleNextRef = useRef<boolean>(false);

  const interactionRef = useRef<PointerInteraction>({ kind: "NONE" });
  const syncTimerRef = useRef<number | null>(null);

  // Debounced sync of full snapshot to AES-256-GCM backend (prevents concurrent POST storms on rapid typing)
  const syncSnapshotToBackend = useCallback(
    (nextTracks: CalendarSessionState["tracks"], nextEvents: CalendarSessionState["events"]) => {
      if (!backendReadyRef.current) {
        return;
      }
      setSyncStatus("SYNCING");
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        void pushCalendarMutation({
          mutationId: generateUuidV4(),
          type: "REPLACE_SNAPSHOT",
          tracks: nextTracks,
          events: nextEvents,
        }).then((res) => {
          if (res.ok) {
            setSyncStatus("SYNCED");
          } else if (res.offline) {
            backendReadyRef.current = false;
            setSyncStatus("LOCAL_FIRST");
          } else {
            setSyncStatus("SYNCED");
          }
        });
      }, 220);
    },
    [],
  );

  const dispatch = useCallback(
    (action: CalendarSessionAction, shouldFocusInspectorTitle: boolean = false) => {
      if (shouldFocusInspectorTitle) {
        focusTitleNextRef.current = true;
      }
      const next = applyCalendarAction(stateRef.current, action);
      rawDispatch(action);

      // Sync persisted data changes (excluding high-frequency LIVE_MOVE_OR_TRIM_EVENT which syncs once on pointerup)
      if (
        action.type === "CREATE_EVENT" ||
        action.type === "UPDATE_EVENT" ||
        action.type === "DELETE_EVENT" ||
        action.type === "DUPLICATE_EVENT" ||
        action.type === "BLADE_SPLIT_EVENT" ||
        action.type === "ADD_TRACK" ||
        action.type === "CYCLE_TRACK_COLOR" ||
        action.type === "RENAME_TRACK" ||
        action.type === "DELETE_TRACK" ||
        action.type === "IMPORT_ICS" ||
        action.type === "UNDO" ||
        action.type === "REDO"
      ) {
        syncSnapshotToBackend(next.tracks, next.events);
      }
    },
    [syncSnapshotToBackend],
  );

  // Initial encrypted backend bootstrap (1 atomic round-trip)
  useEffect(() => {
    let mounted = true;
    if (bootstrapInFlight === null) {
      const seedTracks = stateRef.current.tracks;
      const seedEvents = stateRef.current.events;
      bootstrapInFlight = (async () => {
        const current = await fetchRemoteCalendar();
        if (!current.ok) {
          return { ok: false as const };
        }
        if (current.data.tracks.length > 0) {
          return {
            ok: true as const,
            state: { tracks: current.data.tracks, events: current.data.events },
          };
        }
        const seeded = await pushCalendarMutation({
          mutationId: "initial-calendar-seed-v1",
          type: "BATCH_SEED",
          tracks: seedTracks,
          events: seedEvents,
        });
        if (!seeded.ok) {
          return { ok: false as const };
        }
        return {
          ok: true as const,
          state: { tracks: seeded.data.tracks, events: seeded.data.events },
        };
      })();
    }

    void bootstrapInFlight.then((res) => {
      if (!res.ok) {
        bootstrapInFlight = null;
      }
      if (!mounted) {
        return;
      }
      if (res.ok) {
        backendReadyRef.current = true;
        setSyncStatus("SYNCED");
        rawDispatch({
          type: "HYDRATE_REMOTE_SNAPSHOT",
          tracks: res.state.tracks,
          events: res.state.events,
        });
      } else {
        backendReadyRef.current = false;
        setSyncStatus("LOCAL_FIRST");
      }
    });

    return () => {
      mounted = false;
    };
  }, []);

  // Live "Adesso" clock ticker every 30s
  useEffect(() => {
    const id = window.setInterval(() => {
      const clock = readCurrentWallClock();
      rawDispatch({
        type: "TICK_NOW",
        todayDayIndex: clock.todayDayIndex,
        nowEpochMin: clock.nowEpochMin,
      });
    }, 30_000);
    return () => {
      window.clearInterval(id);
    };
  }, []);

  // Auto-focus Inspector Title input right after creating a new event on the timeline
  useEffect(() => {
    if (focusTitleNextRef.current && state.selectedEventId !== null) {
      focusTitleNextRef.current = false;
      window.requestAnimationFrame(() => {
        inspectorTitleRef.current?.focus();
        inspectorTitleRef.current?.select();
      });
    }
  }, [state.selectedEventId]);

  // Responsive ResizeObserver on main Canvas and Minimap containers
  useEffect(() => {
    const mainEl = mainCanvasContainerRef.current;
    const miniEl = minimapContainerRef.current;
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (mainEl !== null) {
        const rect = mainEl.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          setCanvasSize({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
        }
      }
      if (miniEl !== null) {
        const rect = miniEl.getBoundingClientRect();
        if (rect.width > 0) {
          setMinimapWidth(Math.floor(rect.width));
        }
      }
    });
    if (mainEl !== null) {
      observer.observe(mainEl);
    }
    if (miniEl !== null) {
      observer.observe(miniEl);
    }
    return () => {
      observer.disconnect();
    };
  }, [state.selectedEventId]);

  // Global NLE Keyboard Shortcuts (A = Select, B = Blade, H = Hand, N = Snap, T = Today, Del = Delete, Ctrl+Z/Y = Undo/Redo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        if (isEditableTarget(e.target)) {
          return;
        }
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "REDO" : "UNDO" });
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        if (isEditableTarget(e.target)) {
          return;
        }
        e.preventDefault();
        dispatch({ type: "REDO" });
        return;
      }
      if (e.key === "Escape") {
        setIsAddingTrack(false);
        dispatch({ type: "SELECT_EVENT", eventId: null });
        return;
      }
      if (isEditableTarget(e.target)) {
        return;
      }
      switch (e.key.toLowerCase()) {
        case "a":
          dispatch({ type: "SET_TOOL", tool: "SELECT" });
          break;
        case "b":
          dispatch({ type: "SET_TOOL", tool: "BLADE" });
          break;
        case "h":
          dispatch({ type: "SET_TOOL", tool: "HAND" });
          break;
        case "n":
          dispatch({ type: "TOGGLE_SNAP" });
          break;
        case "t":
          dispatch({ type: "JUMP_TODAY", nowEpochMin: readCurrentWallClock().nowEpochMin });
          break;
        case "=":
        case "+":
          dispatch({ type: "ZOOM_AT_RATIO", factor: 0.75, anchorRatio: 0.5 });
          break;
        case "-":
          dispatch({ type: "ZOOM_AT_RATIO", factor: 1.33, anchorRatio: 0.5 });
          break;
        case "delete":
        case "backspace":
          if (stateRef.current.selectedEventId !== null) {
            e.preventDefault();
            dispatch({ type: "DELETE_EVENT", eventId: stateRef.current.selectedEventId });
          }
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dispatch]);

  const visibleTrackIdSet = useMemo(
    () => new Set(state.tracks.filter((t) => t.visible).map((t) => t.id)),
    [state.tracks],
  );

  const windowEndMin = state.viewportStartMin + state.viewportSpanMin;

  // Expand master + recurring events inside visible window (with 1-day padding on each side for smooth clipping)
  const visibleInstances = useMemo(
    () =>
      expandEventsInWindow(
        state.events,
        visibleTrackIdSet,
        state.viewportStartMin - MINUTES_PER_DAY,
        windowEndMin + MINUTES_PER_DAY,
      ),
    [state.events, visibleTrackIdSet, state.viewportStartMin, windowEndMin],
  );

  const geometry = useMemo(
    () => computeMultiTrackGeometry(state.tracks, visibleInstances),
    [state.tracks, visibleInstances],
  );

  // Clamp scrollTopPx whenever track heights shrink
  const maxScrollTop = useMemo(() => {
    const scrollableAreaH = Math.max(
      1,
      canvasSize.h - (geometry.allDayTopY + geometry.allDayHeightPx),
    );
    const totalTimedH =
      geometry.totalContentHeightPx - (geometry.allDayTopY + geometry.allDayHeightPx);
    return Math.max(0, totalTimedH - scrollableAreaH);
  }, [canvasSize.h, geometry]);

  const effectiveScrollTop = Math.min(scrollTopPx, maxScrollTop);

  useEffect(() => {
    if (trackSidebarScrollRef.current !== null) {
      trackSidebarScrollRef.current.scrollTop = effectiveScrollTop;
    }
  }, [effectiveScrollTop]);

  // Candidate magnetic snap edges (visible clip start/end edges + current Now marker)
  const buildSnapCandidates = useCallback(
    (excludeEventId?: string): number[] => {
      const edges: number[] = [state.nowEpochMin];
      for (const inst of visibleInstances) {
        if (inst.masterEventId === excludeEventId) {
          continue;
        }
        edges.push(inst.startMin, inst.endMin);
      }
      return edges;
    },
    [state.nowEpochMin, visibleInstances],
  );

  const snapEdgeThresholdMin = useMemo(
    () => Math.max(3, (7 / Math.max(200, canvasSize.w)) * state.viewportSpanMin),
    [canvasSize.w, state.viewportSpanMin],
  );

  // Panoramic minimap bounds & miniaturized clips
  const panoramicBounds = useMemo(
    () => computePanoramicBounds(state.viewportStartMin, state.viewportSpanMin),
    [state.viewportStartMin, state.viewportSpanMin],
  );

  const minimapClips = useMemo(() => {
    const visibleTracks = state.tracks.filter((t) => t.visible);
    const trackOrderMap = new Map<string, { readonly index: number; readonly color: string }>();
    visibleTracks.forEach((t, idx) => {
      trackOrderMap.set(t.id, { index: idx, color: t.color });
    });
    const expanded = expandEventsInWindow(
      state.events,
      visibleTrackIdSet,
      panoramicBounds.panoStartMin,
      panoramicBounds.panoStartMin + panoramicBounds.panoSpanMin,
    );
    return expanded.map((inst) => {
      const meta = trackOrderMap.get(inst.trackId) ?? { index: 0, color: "#3b82f6" };
      return {
        startMin: inst.startMin,
        endMin: inst.endMin,
        color: meta.color,
        trackIndex: meta.index,
      };
    });
  }, [
    panoramicBounds.panoSpanMin,
    panoramicBounds.panoStartMin,
    state.events,
    state.tracks,
    visibleTrackIdSet,
  ]);

  // Draw Main Horizontal Multi-Track Canvas 2D
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (canvas === null) {
      return;
    }
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    renderHorizontalCalendarCanvas(canvas, {
      cssWidth: canvasSize.w,
      cssHeight: canvasSize.h,
      devicePixelRatio: dpr,
      viewportStartMin: state.viewportStartMin,
      viewportSpanMin: state.viewportSpanMin,
      scrollTopPx: effectiveScrollTop,
      todayDayIndex: state.todayDayIndex,
      nowEpochMin: state.nowEpochMin,
      activeTool: state.activeTool,
      searchQuery: state.searchQuery,
      selectedEventId: state.selectedEventId,
      hoveredInstanceId,
      skimmerMin,
      activeSnapEdgeMin,
      bladePreview,
      draftPreview,
      liveHUDLabel,
      geometry,
    });
  }, [
    activeSnapEdgeMin,
    bladePreview,
    canvasSize.h,
    canvasSize.w,
    draftPreview,
    effectiveScrollTop,
    geometry,
    hoveredInstanceId,
    liveHUDLabel,
    skimmerMin,
    state.activeTool,
    state.nowEpochMin,
    state.searchQuery,
    state.selectedEventId,
    state.todayDayIndex,
    state.viewportSpanMin,
    state.viewportStartMin,
  ]);

  // Draw Panoramic Navigator Minimap Canvas 2D
  useEffect(() => {
    const canvas = minimapCanvasRef.current;
    if (canvas === null) {
      return;
    }
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    renderCalendarNavigatorMinimap(canvas, {
      cssWidth: minimapWidth,
      cssHeight: MINIMAP_HEIGHT_PX,
      devicePixelRatio: dpr,
      panoStartMin: panoramicBounds.panoStartMin,
      panoSpanMin: panoramicBounds.panoSpanMin,
      viewportStartMin: state.viewportStartMin,
      viewportSpanMin: state.viewportSpanMin,
      todayDayIndex: state.todayDayIndex,
      nowEpochMin: state.nowEpochMin,
      clips: minimapClips,
      trackCount: Math.max(1, state.tracks.filter((t) => t.visible).length),
    });
  }, [
    minimapClips,
    minimapWidth,
    panoramicBounds.panoSpanMin,
    panoramicBounds.panoStartMin,
    state.nowEpochMin,
    state.todayDayIndex,
    state.tracks,
    state.viewportSpanMin,
    state.viewportStartMin,
  ]);

  // =========================================================================
  // Pointer & Wheel Handlers — Main Horizontal Multi-Track Timeline Canvas
  // =========================================================================
  const handleMainCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const canvas = mainCanvasRef.current;
    if (canvas === null) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;

    // Middle-click or Hand tool => smooth horizontal grab-pan
    if (e.button === 1 || state.activeTool === "HAND") {
      canvas.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: "PAN",
        startClientX: e.clientX,
        initialViewportStartMin: state.viewportStartMin,
      };
      setCanvasCursor("grabbing");
      return;
    }
    if (e.button !== 0) {
      return;
    }

    const hit = hitTestHorizontalCalendarCanvas(
      offsetX,
      offsetY,
      canvasSize.w,
      state.viewportStartMin,
      state.viewportSpanMin,
      effectiveScrollTop,
      geometry,
    );

    // Dragging on the top Timecode Ruler pans horizontally across days/weeks
    if (hit.kind === "RULER") {
      canvas.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: "PAN",
        startClientX: e.clientX,
        initialViewportStartMin: state.viewportStartMin,
      };
      setCanvasCursor("grabbing");
      return;
    }

    // Blade Tool [B]: click on a timed clip to split it cleanly into two events
    if (state.activeTool === "BLADE") {
      if (
        (hit.kind === "CLIP_BODY" ||
          hit.kind === "CLIP_TRIM_START" ||
          hit.kind === "CLIP_TRIM_END") &&
        !hit.clip.instance.isAllDay
      ) {
        const grid = adaptiveSnapStepMin(state.viewportSpanMin);
        const rawMin = canvasXToMinute(
          offsetX,
          canvasSize.w,
          state.viewportStartMin,
          state.viewportSpanMin,
        );
        const snapped = snapTimelineMinute(rawMin, state.snapEnabled, grid, [], 0);
        dispatch({
          type: "BLADE_SPLIT_EVENT",
          eventId: hit.clip.instance.masterEventId,
          cutMin: snapped.minute,
        });
      }
      return;
    }

    // Select Tool [A]
    if (hit.kind === "CLIP_TRIM_START") {
      const masterEv = state.events.find((ev) => ev.id === hit.clip.instance.masterEventId);
      if (masterEv === undefined) {
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      rawDispatch({ type: "SELECT_EVENT", eventId: masterEv.id });
      rawDispatch({ type: "CAPTURE_UNDO_CHECKPOINT" });
      interactionRef.current = {
        kind: "TRIM_START",
        eventId: masterEv.id,
        isAllDay: masterEv.isAllDay,
        fixedEndMin: masterEv.endMin,
      };
      setCanvasCursor("ew-resize");
      return;
    }

    if (hit.kind === "CLIP_TRIM_END") {
      const masterEv = state.events.find((ev) => ev.id === hit.clip.instance.masterEventId);
      if (masterEv === undefined) {
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      rawDispatch({ type: "SELECT_EVENT", eventId: masterEv.id });
      rawDispatch({ type: "CAPTURE_UNDO_CHECKPOINT" });
      interactionRef.current = {
        kind: "TRIM_END",
        eventId: masterEv.id,
        isAllDay: masterEv.isAllDay,
        fixedStartMin: masterEv.startMin,
      };
      setCanvasCursor("ew-resize");
      return;
    }

    if (hit.kind === "CLIP_BODY") {
      const masterEv = state.events.find((ev) => ev.id === hit.clip.instance.masterEventId);
      if (masterEv === undefined) {
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      rawDispatch({ type: "SELECT_EVENT", eventId: masterEv.id });
      rawDispatch({ type: "CAPTURE_UNDO_CHECKPOINT" });
      const clickMin = canvasXToMinute(
        offsetX,
        canvasSize.w,
        state.viewportStartMin,
        state.viewportSpanMin,
      );
      interactionRef.current = {
        kind: "MOVE_CLIP",
        eventId: masterEv.id,
        isAllDay: masterEv.isAllDay,
        durationMin: Math.max(15, masterEv.endMin - masterEv.startMin),
        grabOffsetMin: clickMin - masterEv.startMin,
        startClientX: e.clientX,
        hasMoved: false,
      };
      setCanvasCursor("grabbing");
      return;
    }

    if (hit.kind === "EMPTY_TRACK") {
      canvas.setPointerCapture(e.pointerId);
      const step = adaptiveSnapStepMin(state.viewportSpanMin);
      const snappedStart = state.snapEnabled
        ? Math.floor(hit.minute / step) * step
        : Math.round(hit.minute);
      interactionRef.current = {
        kind: "CREATE_DRAFT",
        trackId: hit.track.id,
        trackColor: hit.track.color,
        isAllDay: false,
        anchorMin: snappedStart,
        startClientX: e.clientX,
        isDragging: false,
      };
      return;
    }

    if (hit.kind === "EMPTY_ALL_DAY") {
      canvas.setPointerCapture(e.pointerId);
      const firstVisibleTrack = state.tracks.find((t) => t.visible) ?? state.tracks[0];
      const dayStart = Math.floor(hit.minute / MINUTES_PER_DAY) * MINUTES_PER_DAY;
      interactionRef.current = {
        kind: "CREATE_DRAFT",
        trackId: firstVisibleTrack?.id ?? "cal-work",
        trackColor: firstVisibleTrack?.color ?? "#3b82f6",
        isAllDay: true,
        anchorMin: dayStart,
        startClientX: e.clientX,
        isDragging: false,
      };
    }
  };

  const handleMainCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const canvas = mainCanvasRef.current;
    if (canvas === null) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    const rawMin = canvasXToMinute(
      offsetX,
      canvasSize.w,
      state.viewportStartMin,
      state.viewportSpanMin,
    );
    setSkimmerMin(rawMin);

    const active = interactionRef.current;
    const step = adaptiveSnapStepMin(state.viewportSpanMin);

    if (active.kind === "PAN") {
      const dx = e.clientX - active.startClientX;
      const deltaMin = -(dx / Math.max(1, canvasSize.w)) * state.viewportSpanMin;
      rawDispatch({
        type: "SET_VIEWPORT",
        viewportStartMin: active.initialViewportStartMin + deltaMin,
        viewportSpanMin: state.viewportSpanMin,
      });
      return;
    }

    if (active.kind === "TRIM_START") {
      if (active.isAllDay) {
        const nextDayStart = Math.min(
          active.fixedEndMin - MINUTES_PER_DAY,
          Math.floor(rawMin / MINUTES_PER_DAY) * MINUTES_PER_DAY,
        );
        rawDispatch({
          type: "LIVE_MOVE_OR_TRIM_EVENT",
          eventId: active.eventId,
          startMin: nextDayStart,
          endMin: active.fixedEndMin,
        });
        setLiveHUDLabel(formatEventTimeRangeItalian(nextDayStart, active.fixedEndMin, true));
        return;
      }
      const candidates = buildSnapCandidates(active.eventId);
      const snapped = snapTimelineMinute(
        rawMin,
        state.snapEnabled,
        step,
        candidates,
        snapEdgeThresholdMin,
      );
      const clampedStart = Math.min(active.fixedEndMin - 15, snapped.minute);
      setActiveSnapEdgeMin(snapped.snappedEdgeMin);
      setLiveHUDLabel(
        `${formatEventTimeRangeItalian(clampedStart, active.fixedEndMin, false)} (${formatDurationBadgeItalian(active.fixedEndMin - clampedStart)})`,
      );
      rawDispatch({
        type: "LIVE_MOVE_OR_TRIM_EVENT",
        eventId: active.eventId,
        startMin: clampedStart,
        endMin: active.fixedEndMin,
      });
      return;
    }

    if (active.kind === "TRIM_END") {
      if (active.isAllDay) {
        const nextDayEnd = Math.max(
          active.fixedStartMin + MINUTES_PER_DAY,
          Math.ceil(rawMin / MINUTES_PER_DAY) * MINUTES_PER_DAY,
        );
        rawDispatch({
          type: "LIVE_MOVE_OR_TRIM_EVENT",
          eventId: active.eventId,
          startMin: active.fixedStartMin,
          endMin: nextDayEnd,
        });
        setLiveHUDLabel(formatEventTimeRangeItalian(active.fixedStartMin, nextDayEnd, true));
        return;
      }
      const candidates = buildSnapCandidates(active.eventId);
      const snapped = snapTimelineMinute(
        rawMin,
        state.snapEnabled,
        step,
        candidates,
        snapEdgeThresholdMin,
      );
      const clampedEnd = Math.max(active.fixedStartMin + 15, snapped.minute);
      setActiveSnapEdgeMin(snapped.snappedEdgeMin);
      setLiveHUDLabel(
        `${formatEventTimeRangeItalian(active.fixedStartMin, clampedEnd, false)} (${formatDurationBadgeItalian(clampedEnd - active.fixedStartMin)})`,
      );
      rawDispatch({
        type: "LIVE_MOVE_OR_TRIM_EVENT",
        eventId: active.eventId,
        startMin: active.fixedStartMin,
        endMin: clampedEnd,
      });
      return;
    }

    if (active.kind === "MOVE_CLIP") {
      if (!active.hasMoved && Math.abs(e.clientX - active.startClientX) < 3) {
        return;
      }
      interactionRef.current = { ...active, hasMoved: true };

      if (active.isAllDay) {
        const nextStart =
          Math.round((rawMin - active.grabOffsetMin) / MINUTES_PER_DAY) * MINUTES_PER_DAY;
        const nextEnd = nextStart + active.durationMin;
        rawDispatch({
          type: "LIVE_MOVE_OR_TRIM_EVENT",
          eventId: active.eventId,
          startMin: nextStart,
          endMin: nextEnd,
        });
        setLiveHUDLabel(formatEventTimeRangeItalian(nextStart, nextEnd, true));
        return;
      }

      const desiredStart = rawMin - active.grabOffsetMin;
      const candidates = buildSnapCandidates(active.eventId);
      const startSnap = snapTimelineMinute(
        desiredStart,
        state.snapEnabled,
        step,
        candidates,
        snapEdgeThresholdMin,
      );
      const endSnap = snapTimelineMinute(
        desiredStart + active.durationMin,
        state.snapEnabled,
        step,
        candidates,
        snapEdgeThresholdMin,
      );

      let finalStart = startSnap.minute;
      let snapGuide = startSnap.snappedEdgeMin;
      if (snapGuide === null && endSnap.snappedEdgeMin !== null) {
        finalStart = endSnap.minute - active.durationMin;
        snapGuide = endSnap.snappedEdgeMin;
      }
      const finalEnd = finalStart + active.durationMin;
      setActiveSnapEdgeMin(snapGuide);
      setLiveHUDLabel(formatEventTimeRangeItalian(finalStart, finalEnd, false));

      // Detect vertical drag onto another Calendar Track!
      const contentY = offsetY + effectiveScrollTop;
      const targetRow = geometry.trackRows.find(
        (r) => contentY >= r.topY && contentY < r.topY + r.heightPx,
      );

      rawDispatch({
        type: "LIVE_MOVE_OR_TRIM_EVENT",
        eventId: active.eventId,
        startMin: finalStart,
        endMin: finalEnd,
        ...(targetRow !== undefined ? { trackId: targetRow.track.id } : {}),
      });
      return;
    }

    if (active.kind === "CREATE_DRAFT") {
      const movedPx = Math.abs(e.clientX - active.startClientX);
      if (!active.isDragging && movedPx < 6) {
        return;
      }
      interactionRef.current = { ...active, isDragging: true };

      if (active.isAllDay) {
        const curDay = Math.floor(rawMin / MINUTES_PER_DAY) * MINUTES_PER_DAY;
        const s = Math.min(active.anchorMin, curDay);
        const end = Math.max(active.anchorMin, curDay) + MINUTES_PER_DAY;
        setDraftPreview({
          trackId: active.trackId,
          isAllDay: true,
          startMin: s,
          endMin: end,
          color: active.trackColor,
        });
        return;
      }

      const candidates = buildSnapCandidates();
      const snapped = snapTimelineMinute(
        rawMin,
        state.snapEnabled,
        step,
        candidates,
        snapEdgeThresholdMin,
      );
      setActiveSnapEdgeMin(snapped.snappedEdgeMin);
      const s = Math.min(active.anchorMin, snapped.minute);
      const end = Math.max(s + Math.max(15, step), Math.max(active.anchorMin, snapped.minute));
      setDraftPreview({
        trackId: active.trackId,
        isAllDay: false,
        startMin: s,
        endMin: end,
        color: active.trackColor,
      });
      return;
    }

    // Hover feedback when no drag is active
    const hit = hitTestHorizontalCalendarCanvas(
      offsetX,
      offsetY,
      canvasSize.w,
      state.viewportStartMin,
      state.viewportSpanMin,
      effectiveScrollTop,
      geometry,
    );

    if (state.activeTool === "HAND") {
      setHoveredInstanceId(null);
      setBladePreview(null);
      setCanvasCursor("grab");
      return;
    }

    if (state.activeTool === "BLADE") {
      if (
        (hit.kind === "CLIP_BODY" ||
          hit.kind === "CLIP_TRIM_START" ||
          hit.kind === "CLIP_TRIM_END") &&
        !hit.clip.instance.isAllDay
      ) {
        const snapped = snapTimelineMinute(rawMin, state.snapEnabled, step, [], 0);
        setHoveredInstanceId(hit.clip.instance.instanceId);
        setBladePreview({
          instanceId: hit.clip.instance.instanceId,
          cutMin: snapped.minute,
        });
        setCanvasCursor("crosshair");
      } else {
        setHoveredInstanceId(null);
        setBladePreview(null);
        setCanvasCursor(hit.kind === "RULER" ? "grab" : "default");
      }
      return;
    }

    setBladePreview(null);
    if (hit.kind === "CLIP_TRIM_START" || hit.kind === "CLIP_TRIM_END") {
      setHoveredInstanceId(hit.clip.instance.instanceId);
      setCanvasCursor("ew-resize");
    } else if (hit.kind === "CLIP_BODY") {
      setHoveredInstanceId(hit.clip.instance.instanceId);
      setCanvasCursor("pointer");
    } else if (hit.kind === "RULER") {
      setHoveredInstanceId(null);
      setCanvasCursor("grab");
    } else if (hit.kind === "EMPTY_TRACK" || hit.kind === "EMPTY_ALL_DAY") {
      setHoveredInstanceId(null);
      setCanvasCursor("crosshair");
    } else {
      setHoveredInstanceId(null);
      setCanvasCursor("default");
    }
  };

  const finishMainCanvasInteraction = (): void => {
    const active = interactionRef.current;
    interactionRef.current = { kind: "NONE" };
    setActiveSnapEdgeMin(null);
    setLiveHUDLabel(null);

    if (active.kind === "MOVE_CLIP" || active.kind === "TRIM_START" || active.kind === "TRIM_END") {
      if (active.kind === "MOVE_CLIP" && !active.hasMoved) {
        rawDispatch({ type: "DISCARD_LAST_CHECKPOINT_IF_UNCHANGED" });
      } else {
        const before = stateRef.current.past[stateRef.current.past.length - 1];
        if (before !== undefined && before.events === stateRef.current.events) {
          rawDispatch({ type: "DISCARD_LAST_CHECKPOINT_IF_UNCHANGED" });
        } else {
          syncSnapshotToBackend(stateRef.current.tracks, stateRef.current.events);
        }
      }
      setCanvasCursor("default");
      return;
    }

    if (active.kind === "CREATE_DRAFT") {
      const draft = draftPreview;
      setDraftPreview(null);
      if (active.isDragging && draft !== null) {
        dispatch(
          {
            type: "CREATE_EVENT",
            trackId: draft.trackId,
            title: "Nuovo evento",
            startMin: draft.startMin,
            endMin: draft.endMin,
            isAllDay: draft.isAllDay,
          },
          true,
        );
      } else {
        // Simple click on empty space closes Inspector
        dispatch({ type: "SELECT_EVENT", eventId: null });
      }
      return;
    }

    if (active.kind === "PAN") {
      setCanvasCursor("default");
    }
  };

  // Double-click on empty track creates a 60-minute event (or 1-day all-day event) immediately
  const handleMainCanvasDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>): void => {
    const canvas = mainCanvasRef.current;
    if (canvas === null || state.activeTool !== "SELECT") {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    const hit = hitTestHorizontalCalendarCanvas(
      offsetX,
      offsetY,
      canvasSize.w,
      state.viewportStartMin,
      state.viewportSpanMin,
      effectiveScrollTop,
      geometry,
    );
    const step = adaptiveSnapStepMin(state.viewportSpanMin);
    if (hit.kind === "EMPTY_TRACK") {
      const startMin = Math.floor(hit.minute / step) * step;
      dispatch(
        {
          type: "CREATE_EVENT",
          trackId: hit.track.id,
          title: "Nuovo evento",
          startMin,
          endMin: startMin + 60,
          isAllDay: false,
        },
        true,
      );
    } else if (hit.kind === "EMPTY_ALL_DAY") {
      const firstTrack = state.tracks.find((t) => t.visible) ?? state.tracks[0];
      const dayStart = Math.floor(hit.minute / MINUTES_PER_DAY) * MINUTES_PER_DAY;
      dispatch(
        {
          type: "CREATE_EVENT",
          trackId: firstTrack?.id ?? "cal-work",
          title: "Evento giornaliero",
          startMin: dayStart,
          endMin: dayStart + MINUTES_PER_DAY,
          isAllDay: true,
        },
        true,
      );
    }
  };

  // Smooth Cursor-Anchored Wheel Zoom & Shift/Horizontal Pan
  const handleMainCanvasWheel = (e: ReactWheelEvent<HTMLCanvasElement>): void => {
    e.preventDefault();
    const canvas = mainCanvasRef.current;
    if (canvas === null) {
      return;
    }

    // Alt + Wheel scrolls tracks vertically when many tracks exist
    if (e.altKey && maxScrollTop > 0) {
      setScrollTopPx((prev) => Math.max(0, Math.min(maxScrollTop, prev + e.deltaY)));
      return;
    }

    // Horizontal trackpad swipe or Shift + Wheel pans smoothly along the horizontal time axis
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const rawDeltaPx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const panMin = (rawDeltaPx / Math.max(200, canvasSize.w)) * state.viewportSpanMin * 0.65;
      rawDispatch({ type: "PAN_VIEWPORT", deltaMin: panMin });
      return;
    }

    // Default Wheel / Ctrl+Wheel: smooth FCPX cursor-anchored zoom!
    const rect = canvas.getBoundingClientRect();
    const anchorRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const factor = e.deltaY > 0 ? 1.16 : 0.86;
    rawDispatch({
      type: "ZOOM_AT_RATIO",
      factor,
      anchorRatio,
    });
  };

  // =========================================================================
  // Panoramic Navigator Minimap Pointer Handlers (Drag Lens / Resize Grips)
  // =========================================================================
  const handleMinimapPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const canvas = minimapCanvasRef.current;
    if (canvas === null) {
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const ox = e.clientX - rect.left;
    const w = Math.max(1, rect.width);

    const toMiniX = (m: number): number =>
      ((m - panoramicBounds.panoStartMin) / panoramicBounds.panoSpanMin) * w;
    const lx1 = toMiniX(state.viewportStartMin);
    const lx2 = toMiniX(state.viewportStartMin + state.viewportSpanMin);

    if (Math.abs(ox - lx1) <= 7) {
      interactionRef.current = {
        kind: "MINIMAP_DRAG",
        mode: "RESIZE_LEFT",
        startClientX: e.clientX,
        initialStartMin: state.viewportStartMin,
        initialEndMin: state.viewportStartMin + state.viewportSpanMin,
        panoSpanMin: panoramicBounds.panoSpanMin,
        minimapWidth: w,
      };
      return;
    }
    if (Math.abs(ox - lx2) <= 7) {
      interactionRef.current = {
        kind: "MINIMAP_DRAG",
        mode: "RESIZE_RIGHT",
        startClientX: e.clientX,
        initialStartMin: state.viewportStartMin,
        initialEndMin: state.viewportStartMin + state.viewportSpanMin,
        panoSpanMin: panoramicBounds.panoSpanMin,
        minimapWidth: w,
      };
      return;
    }

    // If clicked outside the amber lens, recenter lens immediately on clicked point
    let initialStart = state.viewportStartMin;
    if (ox < lx1 || ox > lx2) {
      const clickedMin = panoramicBounds.panoStartMin + (ox / w) * panoramicBounds.panoSpanMin;
      initialStart = Math.round(clickedMin - state.viewportSpanMin / 2);
      rawDispatch({
        type: "SET_VIEWPORT",
        viewportStartMin: initialStart,
        viewportSpanMin: state.viewportSpanMin,
      });
    }

    interactionRef.current = {
      kind: "MINIMAP_DRAG",
      mode: "MOVE",
      startClientX: e.clientX,
      initialStartMin: initialStart,
      initialEndMin: initialStart + state.viewportSpanMin,
      panoSpanMin: panoramicBounds.panoSpanMin,
      minimapWidth: w,
    };
  };

  const handleMinimapPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const active = interactionRef.current;
    if (active.kind !== "MINIMAP_DRAG") {
      return;
    }
    const dx = e.clientX - active.startClientX;
    const deltaMin = (dx / active.minimapWidth) * active.panoSpanMin;

    if (active.mode === "MOVE") {
      rawDispatch({
        type: "SET_VIEWPORT",
        viewportStartMin: active.initialStartMin + deltaMin,
        viewportSpanMin: active.initialEndMin - active.initialStartMin,
      });
    } else if (active.mode === "RESIZE_LEFT") {
      const nextStart = Math.min(
        active.initialEndMin - MIN_VIEWPORT_SPAN_MIN,
        active.initialStartMin + deltaMin,
      );
      rawDispatch({
        type: "SET_VIEWPORT",
        viewportStartMin: nextStart,
        viewportSpanMin: active.initialEndMin - nextStart,
      });
    } else {
      const nextEnd = Math.max(
        active.initialStartMin + MIN_VIEWPORT_SPAN_MIN,
        active.initialEndMin + deltaMin,
      );
      rawDispatch({
        type: "SET_VIEWPORT",
        viewportStartMin: active.initialStartMin,
        viewportSpanMin: nextEnd - active.initialStartMin,
      });
    }
  };

  const handleMinimapPointerUp = (): void => {
    if (interactionRef.current.kind === "MINIMAP_DRAG") {
      interactionRef.current = { kind: "NONE" };
    }
  };

  // =========================================================================
  // Toolbar & Inspector Actions (.ics Import/Export, Quick Create, Add Track)
  // =========================================================================
  const handleIcsImportFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file === undefined) {
      return;
    }
    void file.text().then((rawIcs) => {
      dispatch({ type: "IMPORT_ICS", rawIcs });
    });
    e.target.value = "";
  };

  const handleExportIcs = (): void => {
    const icsText = serializeCalendarToIcs(state.tracks, state.events);
    const blob = new Blob([icsText], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "timeline-calendar.ics";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCreateEventFromToolbar = (): void => {
    const targetTrack = state.tracks.find((t) => t.visible) ?? state.tracks[0];
    const centerMin = state.viewportStartMin + state.viewportSpanMin * 0.35;
    const snappedStart = Math.round(centerMin / 30) * 30;
    dispatch(
      {
        type: "CREATE_EVENT",
        trackId: targetTrack?.id ?? "cal-work",
        title: "Nuovo evento",
        startMin: snappedStart,
        endMin: snappedStart + 60,
        isAllDay: false,
      },
      true,
    );
  };

  const handleAddTrackSubmit = (e: FormEvent): void => {
    e.preventDefault();
    if (newTrackName.trim().length === 0) {
      return;
    }
    dispatch({ type: "ADD_TRACK", name: newTrackName.trim() });
    setNewTrackName("");
    setIsAddingTrack(false);
  };

  const setZoomPresetCentered = (targetSpanMin: number): void => {
    const centerMin = state.viewportStartMin + state.viewportSpanMin / 2;
    let nextStart = Math.round(centerMin - targetSpanMin / 2);
    if (targetSpanMin === MINUTES_PER_DAY) {
      nextStart = Math.floor(centerMin / MINUTES_PER_DAY) * MINUTES_PER_DAY;
    } else if (targetSpanMin === MINUTES_PER_WEEK) {
      const centerDay = Math.floor(centerMin / MINUTES_PER_DAY);
      const wd = (((centerDay + 3) % 7) + 7) % 7;
      nextStart = (centerDay - wd) * MINUTES_PER_DAY;
    }
    rawDispatch({
      type: "SET_VIEWPORT",
      viewportStartMin: nextStart,
      viewportSpanMin: targetSpanMin,
    });
  };

  const selectedEvent: CalendarEvent | undefined = useMemo(
    () =>
      state.selectedEventId !== null
        ? state.events.find((ev) => ev.id === state.selectedEventId)
        : undefined,
    [state.events, state.selectedEventId],
  );

  const hiddenTracks = useMemo(() => state.tracks.filter((t) => !t.visible), [state.tracks]);

  const trackEventCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ev of state.events) {
      counts.set(ev.trackId, (counts.get(ev.trackId) ?? 0) + 1);
    }
    return counts;
  }, [state.events]);

  const selectedStartIso =
    selectedEvent !== undefined ? minToIsoDateAndTime(selectedEvent.startMin) : null;
  const selectedEndIso =
    selectedEvent !== undefined
      ? minToIsoDateAndTime(
          selectedEvent.isAllDay
            ? Math.max(selectedEvent.startMin, selectedEvent.endMin - MINUTES_PER_DAY)
            : selectedEvent.endMin,
        )
      : null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
        background: "#0b0f14",
        color: "#e2e8f0",
      }}
    >
      {/* =================================================================== */}
      {/* DECK 1: GOOGLE CALENDAR NAVIGATION + SEARCH + .ICS + NEW EVENT      */}
      {/* =================================================================== */}
      <header
        style={{
          height: 44,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          padding: "0 14px",
          background: "#131922",
          borderBottom: "1px solid #202a38",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, flexShrink: 0 }}>
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: "50%",
                background:
                  syncStatus === "SYNCED"
                    ? "#22c55e"
                    : syncStatus === "SYNCING"
                      ? "#f59e0b"
                      : "#64748b",
                boxShadow: syncStatus === "SYNCED" ? "0 0 8px rgba(34,197,94,0.6)" : "none",
              }}
              title={
                syncStatus === "SYNCED"
                  ? "Workspace Cifrato AES-256-GCM Sincronizzato"
                  : syncStatus === "SYNCING"
                    ? "Sincronizzazione cifrata in corso..."
                    : "Modalità Locale Offline-First"
              }
            />
            <span style={{ fontWeight: 700, fontSize: 15, letterSpacing: -0.2 }}>
              Timeline Calendar
            </span>
          </div>

          <div style={dividerVertStyle} />

          <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              onClick={() =>
                rawDispatch({
                  type: "PAN_VIEWPORT",
                  deltaMin: -Math.max(180, Math.round(state.viewportSpanMin * 0.85)),
                })
              }
              style={iconToolBtnStyle}
              title="Periodo precedente"
            >
              ◀
            </button>
            <button
              type="button"
              onClick={() =>
                rawDispatch({
                  type: "JUMP_TODAY",
                  nowEpochMin: readCurrentWallClock().nowEpochMin,
                })
              }
              style={toolbarBtnStyle}
              title="Vai a Oggi (Tasto T)"
            >
              Oggi
            </button>
            <button
              type="button"
              onClick={() =>
                rawDispatch({
                  type: "PAN_VIEWPORT",
                  deltaMin: Math.max(180, Math.round(state.viewportSpanMin * 0.85)),
                })
              }
              style={iconToolBtnStyle}
              title="Periodo successivo"
            >
              ▶
            </button>
          </div>

          <span
            style={{
              fontSize: 13.5,
              fontWeight: 600,
              color: "#f1f5f9",
              whiteSpace: "nowrap",
            }}
          >
            {formatVisibleRangeHeaderItalian(state.viewportStartMin, windowEndMin)}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <input
            type="search"
            value={state.searchQuery}
            onChange={(e) => dispatch({ type: "SET_SEARCH_QUERY", query: e.target.value })}
            placeholder="Cerca eventi..."
            style={{
              width: 175,
              padding: "4px 9px",
              borderRadius: 6,
              border: "1px solid #2b384b",
              background: "#0d1219",
              color: "#e2e8f0",
              fontSize: 12,
            }}
          />

          <input
            ref={fileInputRef}
            type="file"
            accept=".ics,text/calendar"
            onChange={handleIcsImportFile}
            style={{ display: "none" }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            style={toolbarBtnStyle}
            title="Importa calendario standard RFC 5545 (.ics)"
          >
            Importa .ics
          </button>
          <button
            type="button"
            onClick={handleExportIcs}
            style={toolbarBtnStyle}
            title="Esporta tutti gli eventi in formato standard .ics"
          >
            Esporta .ics
          </button>

          <button
            type="button"
            onClick={handleCreateEventFromToolbar}
            style={primaryCreateBtnStyle}
          >
            + Nuovo Evento
          </button>
        </div>
      </header>

      {/* =================================================================== */}
      {/* DECK 2: FINAL CUT PRO X EDITING TOOLS + CONTINUOUS HORIZONTAL ZOOM  */}
      {/* =================================================================== */}
      <div
        style={{
          height: 36,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "0 14px",
          background: "#0f141c",
          borderBottom: "1px solid #232e3d",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          {(
            [
              {
                tool: "SELECT",
                label: "Selezione",
                shortcut: "A",
                hint: "Sposta, ridimensiona bordi [ ] o trascina sullo spazio vuoto per creare (A)",
              },
              {
                tool: "BLADE",
                label: "Lametta",
                shortcut: "B",
                hint: "Taglia un evento in due blocchi distinti nel punto cliccato (B)",
              },
              {
                tool: "HAND",
                label: "Mano",
                shortcut: "H",
                hint: "Trascina per scorrere liberamente lungo la timeline orizzontale (H)",
              },
            ] as const satisfies readonly {
              readonly tool: NleToolMode;
              readonly label: string;
              readonly shortcut: string;
              readonly hint: string;
            }[]
          ).map((item) => {
            const active = state.activeTool === item.tool;
            return (
              <button
                key={item.tool}
                type="button"
                onClick={() => dispatch({ type: "SET_TOOL", tool: item.tool })}
                style={active ? activeToolBtnStyle : toolbarBtnStyle}
                title={item.hint}
              >
                {item.label}{" "}
                <span style={{ opacity: 0.65, fontSize: 10.5 }}>[{item.shortcut}]</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => dispatch({ type: "TOGGLE_SNAP" })}
            style={state.snapEnabled ? activeAmberBtnStyle : toolbarBtnStyle}
            title="Aggancio magnetico ai bordi degli eventi e alla griglia oraria senza spostare altri eventi (N)"
          >
            Snap {state.snapEnabled ? "ON" : "OFF"}{" "}
            <span style={{ opacity: 0.7, fontSize: 10.5 }}>[N]</span>
          </button>

          <div style={dividerVertStyle} />

          <button
            type="button"
            disabled={!state.canUndo}
            onClick={() => dispatch({ type: "UNDO" })}
            style={state.canUndo ? iconToolBtnStyle : disabledIconBtnStyle}
            title="Annulla (Ctrl/Cmd+Z)"
          >
            ↶ Annulla
          </button>
          <button
            type="button"
            disabled={!state.canRedo}
            onClick={() => dispatch({ type: "REDO" })}
            style={state.canRedo ? iconToolBtnStyle : disabledIconBtnStyle}
            title="Ripeti (Ctrl/Cmd+Shift+Z)"
          >
            ↷ Ripeti
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>SCALA:</span>
          <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
            {ZOOM_PRESETS.map((preset) => {
              const isCurrent =
                Math.abs(state.viewportSpanMin - preset.spanMin) / preset.spanMin < 0.14;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setZoomPresetCentered(preset.spanMin)}
                  style={isCurrent ? activePresetBtnStyle : presetBtnStyle}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <input
            type="range"
            aria-label="Zoom continuo timeline"
            min={0}
            max={1000}
            value={1000 - spanToLogSlider(state.viewportSpanMin)}
            onChange={(e) => {
              const targetSpan = logSliderToSpan(1000 - Number(e.target.value));
              setZoomPresetCentered(targetSpan);
            }}
            style={{ width: 96, accentColor: "#3b82f6", cursor: "pointer" }}
            title="Slider Zoom Continuo FCPX (da 3 ore a 45 giorni)"
          />
        </div>
      </div>

      {/* =================================================================== */}
      {/* ROW 2: FCPX PANORAMIC MONTH NAVIGATOR BAR (Draggable/Resizable Lens) */}
      {/* =================================================================== */}
      <div
        style={{
          height: MINIMAP_HEIGHT_PX,
          flexShrink: 0,
          display: "flex",
          background: "#0b0e13",
          borderBottom: "1px solid #232e3d",
        }}
      >
        <div
          style={{
            width: TRACK_SIDEBAR_WIDTH_PX,
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 12px",
            borderRight: "1px solid #232e3d",
            fontSize: 10.5,
            fontWeight: 600,
            letterSpacing: 0.4,
            color: "#94a3b8",
          }}
        >
          <span>PANORAMICA</span>
          <span style={{ color: "#f59e0b" }}>
            {formatDurationBadgeItalian(state.viewportSpanMin)}
          </span>
        </div>

        <div ref={minimapContainerRef} style={{ flex: 1, minWidth: 0, position: "relative" }}>
          <canvas
            ref={minimapCanvasRef}
            onPointerDown={handleMinimapPointerDown}
            onPointerMove={handleMinimapPointerMove}
            onPointerUp={handleMinimapPointerUp}
            onPointerCancel={handleMinimapPointerUp}
            style={{
              width: "100%",
              height: MINIMAP_HEIGHT_PX,
              display: "block",
              cursor: "ew-resize",
              touchAction: "none",
            }}
          />
        </div>

        {selectedEvent !== undefined && (
          <div
            style={{
              width: INSPECTOR_WIDTH_PX,
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 14px",
              borderLeft: "1px solid #232e3d",
              background: "#121720",
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: 0.5,
              color: "#94a3b8",
            }}
          >
            <span>ISPETTORE EVENTO</span>
            <button
              type="button"
              onClick={() => dispatch({ type: "SELECT_EVENT", eventId: null })}
              style={{
                background: "transparent",
                border: "none",
                color: "#94a3b8",
                cursor: "pointer",
                fontSize: 14,
                padding: "0 4px",
              }}
              title="Chiudi Ispettore (Esc)"
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {/* =================================================================== */}
      {/* ROW 3: FULL-VIEWPORT MULTI-TRACK NLE WORKSPACE                      */}
      {/* =================================================================== */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>
        {/* LEFT COLUMN: Calendar Track Headers (Synchronized 1:1 with Canvas Lanes) */}
        <aside
          style={{
            width: TRACK_SIDEBAR_WIDTH_PX,
            flexShrink: 0,
            display: "flex",
            flexDirection: "column",
            background: "#11161f",
            borderRight: "1px solid #242f3f",
          }}
        >
          {/* Corner cell aligned with 2-Tier Timecode Ruler (48px) */}
          <div
            style={{
              height: geometry.rulerHeightPx,
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 12px",
              borderBottom: "1px solid #232e3d",
              background: "#141b26",
            }}
          >
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.5, color: "#94a3b8" }}>
              CALENDARI / TRACCE
            </span>
            <button
              type="button"
              onClick={() => setIsAddingTrack((v) => !v)}
              style={{
                padding: "2px 7px",
                fontSize: 11,
                fontWeight: 600,
                borderRadius: 4,
                border: "1px solid #2e3c51",
                background: "#1b2432",
                color: "#e2e8f0",
                cursor: "pointer",
              }}
              title="Aggiungi un nuovo calendario / traccia orizzontale"
            >
              + Traccia
            </button>
          </div>

          {isAddingTrack && (
            <form
              onSubmit={handleAddTrackSubmit}
              style={{
                padding: "8px 10px",
                background: "#17202d",
                borderBottom: "1px solid #283548",
                display: "flex",
                gap: 6,
              }}
            >
              <input
                type="text"
                autoFocus
                value={newTrackName}
                onChange={(e) => setNewTrackName(e.target.value)}
                placeholder="Nome calendario..."
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: "4px 7px",
                  fontSize: 12,
                  borderRadius: 4,
                  border: "1px solid #35465e",
                  background: "#0d1219",
                  color: "#f8fafc",
                }}
              />
              <button type="submit" style={primarySmallBtnStyle}>
                Crea
              </button>
            </form>
          )}

          {/* Sticky All-Day Track Header */}
          <div
            style={{
              height: geometry.allDayHeightPx,
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 12px",
              background: "#131a24",
              borderBottom: "1px solid #2b384b",
              fontSize: 11.5,
              fontWeight: 600,
              color: "#cbd5e1",
            }}
          >
            <span>Tutto il giorno</span>
            <span style={{ fontSize: 10.5, color: "#64748b" }}>
              {geometry.allDayClips.length > 0 ? `${geometry.allDayClips.length}` : ""}
            </span>
          </div>

          {/* Scrollable Active Calendar Track Headers (exact pixel parity with Canvas) */}
          <div
            ref={trackSidebarScrollRef}
            onScroll={(e) => {
              setScrollTopPx(e.currentTarget.scrollTop);
            }}
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              overflowX: "hidden",
            }}
          >
            {geometry.trackRows.map((row) => {
              const count = trackEventCounts.get(row.track.id) ?? 0;
              return (
                <div
                  key={row.track.id}
                  style={{
                    height: row.heightPx,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "0 10px 0 0",
                    borderBottom: "1px solid #222c3a",
                    background: "#11161f",
                  }}
                >
                  {/* Vertical Track Color Strip */}
                  <div
                    style={{
                      width: 4,
                      alignSelf: "stretch",
                      background: row.track.color,
                      flexShrink: 0,
                    }}
                  />

                  {/* Visibility Checkbox / Toggle */}
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({ type: "TOGGLE_TRACK_VISIBILITY", trackId: row.track.id })
                    }
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 4,
                      border: `1.5px solid ${row.track.color}`,
                      background: row.track.color,
                      color: "#ffffff",
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      padding: 0,
                      flexShrink: 0,
                    }}
                    title="Nascondi traccia calendario"
                  >
                    ✓
                  </button>

                  {/* Track Name & Sub-lane / Event Info */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 600,
                        color: "#f1f5f9",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                      title={row.track.name}
                    >
                      {row.track.name}
                    </div>
                    <div style={{ fontSize: 10.5, color: "#64748b", marginTop: 2 }}>
                      {count} {count === 1 ? "evento" : "eventi"}
                      {row.laneCount > 1 ? ` • ${row.laneCount} corsie` : ""}
                    </div>
                  </div>

                  {/* Cycle Color Swatch */}
                  <button
                    type="button"
                    onClick={() => dispatch({ type: "CYCLE_TRACK_COLOR", trackId: row.track.id })}
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: "50%",
                      border: "1px solid rgba(255,255,255,0.35)",
                      background: row.track.color,
                      cursor: "pointer",
                      padding: 0,
                      flexShrink: 0,
                    }}
                    title="Cambia colore traccia"
                  />
                </div>
              );
            })}
          </div>

          {/* Muted / Hidden Calendars Tray so user can re-enable with 1 click */}
          {hiddenTracks.length > 0 && (
            <div
              style={{
                padding: "8px 10px",
                borderTop: "1px solid #242f3f",
                background: "#0d1219",
              }}
            >
              <div style={{ fontSize: 10, fontWeight: 700, color: "#64748b", marginBottom: 5 }}>
                CALENDARI NASCOSTI ({hiddenTracks.length})
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                {hiddenTracks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => dispatch({ type: "TOGGLE_TRACK_VISIBILITY", trackId: t.id })}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "3px 7px",
                      borderRadius: 4,
                      border: "1px solid #283548",
                      background: "#141b25",
                      color: "#94a3b8",
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                    title="Mostra di nuovo sulla timeline"
                  >
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: "50%",
                        background: t.color,
                      }}
                    />
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* CENTER: Full-Height High-DPI HTML5 Canvas 2D Horizontal Multi-Track Timeline */}
        <div
          ref={mainCanvasContainerRef}
          style={{
            flex: 1,
            minWidth: 0,
            height: "100%",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <canvas
            ref={mainCanvasRef}
            onPointerDown={handleMainCanvasPointerDown}
            onPointerMove={handleMainCanvasPointerMove}
            onPointerUp={finishMainCanvasInteraction}
            onPointerCancel={finishMainCanvasInteraction}
            onPointerLeave={() => {
              if (interactionRef.current.kind === "NONE") {
                setSkimmerMin(null);
                setHoveredInstanceId(null);
                setBladePreview(null);
              }
            }}
            onDoubleClick={handleMainCanvasDoubleClick}
            onWheel={handleMainCanvasWheel}
            style={{
              width: "100%",
              height: "100%",
              display: "block",
              cursor: canvasCursor,
              touchAction: "none",
            }}
          />
        </div>

        {/* RIGHT COLUMN: FCPX Event Inspector Drawer (Google Calendar Event Attributes) */}
        {selectedEvent !== undefined && selectedStartIso !== null && selectedEndIso !== null && (
          <aside
            style={{
              width: INSPECTOR_WIDTH_PX,
              flexShrink: 0,
              height: "100%",
              overflowY: "auto",
              background: "#121720",
              borderLeft: "1px solid #242f3f",
              padding: "14px",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              userSelect: "text",
            }}
          >
            {/* Event Title */}
            <div>
              <label style={inspectorLabelStyle} htmlFor="ev-title-input">
                Titolo evento
              </label>
              <input
                id="ev-title-input"
                ref={inspectorTitleRef}
                type="text"
                value={selectedEvent.title}
                onChange={(e) =>
                  dispatch({
                    type: "UPDATE_EVENT",
                    eventId: selectedEvent.id,
                    coalesceKey: `title:${selectedEvent.id}`,
                    patch: { title: e.target.value },
                  })
                }
                style={{
                  ...inspectorInputStyle,
                  fontSize: 14,
                  fontWeight: 600,
                }}
              />
            </div>

            {/* Calendar Track Selector */}
            <div>
              <label style={inspectorLabelStyle} htmlFor="ev-track-select">
                Calendario / Traccia
              </label>
              <select
                id="ev-track-select"
                value={selectedEvent.trackId}
                onChange={(e) =>
                  dispatch({
                    type: "UPDATE_EVENT",
                    eventId: selectedEvent.id,
                    patch: { trackId: e.target.value },
                  })
                }
                style={inspectorInputStyle}
              >
                {state.tracks.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name}
                  </option>
                ))}
              </select>
            </div>

            {/* All-Day Toggle + Duration Pill */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "6px 10px",
                borderRadius: 6,
                background: "#0d1219",
                border: "1px solid #232f40",
              }}
            >
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 7,
                  fontSize: 12.5,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={selectedEvent.isAllDay}
                  onChange={(e) =>
                    dispatch({
                      type: "UPDATE_EVENT",
                      eventId: selectedEvent.id,
                      patch: { isAllDay: e.target.checked },
                    })
                  }
                />
                <span>Tutto il giorno</span>
              </label>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: "#93c5fd",
                  background: "#172554",
                  padding: "2px 8px",
                  borderRadius: 999,
                }}
              >
                {formatDurationBadgeItalian(selectedEvent.endMin - selectedEvent.startMin)}
              </span>
            </div>

            {/* Start Date & Time */}
            <div>
              <span style={inspectorLabelStyle}>Inizio</span>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="date"
                  value={selectedStartIso.dateIso}
                  onChange={(e) => {
                    const parsed = parseIsoDateAndTimeToMin(
                      e.target.value,
                      selectedEvent.isAllDay ? "00:00" : selectedStartIso.timeHHMM,
                    );
                    if (parsed !== null) {
                      const dur = Math.max(15, selectedEvent.endMin - selectedEvent.startMin);
                      dispatch({
                        type: "UPDATE_EVENT",
                        eventId: selectedEvent.id,
                        patch: { startMin: parsed, endMin: parsed + dur },
                      });
                    }
                  }}
                  style={{ ...inspectorInputStyle, flex: 1 }}
                />
                {!selectedEvent.isAllDay && (
                  <input
                    type="time"
                    value={selectedStartIso.timeHHMM}
                    onChange={(e) => {
                      const parsed = parseIsoDateAndTimeToMin(
                        selectedStartIso.dateIso,
                        e.target.value,
                      );
                      if (parsed !== null) {
                        const nextEnd = Math.max(parsed + 15, selectedEvent.endMin);
                        dispatch({
                          type: "UPDATE_EVENT",
                          eventId: selectedEvent.id,
                          patch: { startMin: parsed, endMin: nextEnd },
                        });
                      }
                    }}
                    style={{ ...inspectorInputStyle, width: 104 }}
                  />
                )}
              </div>
            </div>

            {/* End Date & Time */}
            <div>
              <span style={inspectorLabelStyle}>Fine</span>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="date"
                  value={selectedEndIso.dateIso}
                  onChange={(e) => {
                    const parsed = parseIsoDateAndTimeToMin(
                      e.target.value,
                      selectedEvent.isAllDay ? "00:00" : selectedEndIso.timeHHMM,
                    );
                    if (parsed !== null) {
                      const targetEnd = selectedEvent.isAllDay ? parsed + MINUTES_PER_DAY : parsed;
                      if (targetEnd > selectedEvent.startMin) {
                        dispatch({
                          type: "UPDATE_EVENT",
                          eventId: selectedEvent.id,
                          patch: { endMin: targetEnd },
                        });
                      }
                    }
                  }}
                  style={{ ...inspectorInputStyle, flex: 1 }}
                />
                {!selectedEvent.isAllDay && (
                  <input
                    type="time"
                    value={selectedEndIso.timeHHMM}
                    onChange={(e) => {
                      const parsed = parseIsoDateAndTimeToMin(
                        selectedEndIso.dateIso,
                        e.target.value,
                      );
                      if (parsed !== null && parsed > selectedEvent.startMin) {
                        dispatch({
                          type: "UPDATE_EVENT",
                          eventId: selectedEvent.id,
                          patch: { endMin: parsed },
                        });
                      }
                    }}
                    style={{ ...inspectorInputStyle, width: 104 }}
                  />
                )}
              </div>
            </div>

            {/* Recurrence (RFC 5545 RRULE) */}
            <div>
              <label style={inspectorLabelStyle} htmlFor="ev-recurrence-select">
                Ricorrenza
              </label>
              <select
                id="ev-recurrence-select"
                value={selectedEvent.recurrence}
                onChange={(e) =>
                  dispatch({
                    type: "UPDATE_EVENT",
                    eventId: selectedEvent.id,
                    patch: { recurrence: e.target.value as RecurrenceFreq },
                  })
                }
                style={inspectorInputStyle}
              >
                <option value="NONE">Non si ripete</option>
                <option value="DAILY">Ogni giorno</option>
                <option value="WEEKLY">Ogni settimana</option>
                <option value="MONTHLY">Ogni mese</option>
                <option value="YEARLY">Ogni anno</option>
              </select>
            </div>

            {/* Location */}
            <div>
              <label style={inspectorLabelStyle} htmlFor="ev-location-input">
                Luogo / Link chiamata
              </label>
              <input
                id="ev-location-input"
                type="text"
                value={selectedEvent.location}
                placeholder="Aggiungi luogo o stanza..."
                onChange={(e) =>
                  dispatch({
                    type: "UPDATE_EVENT",
                    eventId: selectedEvent.id,
                    coalesceKey: `loc:${selectedEvent.id}`,
                    patch: { location: e.target.value },
                  })
                }
                style={inspectorInputStyle}
              />
            </div>

            {/* Attendees */}
            <div>
              <label style={inspectorLabelStyle} htmlFor="ev-attendees-input">
                Invitati (email separate da virgola)
              </label>
              <input
                id="ev-attendees-input"
                type="text"
                value={selectedEvent.attendees.join(", ")}
                placeholder="nome@azienda.it, collega@cliente.it"
                onChange={(e) => {
                  const list = e.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .filter((s) => s.length > 0);
                  dispatch({
                    type: "UPDATE_EVENT",
                    eventId: selectedEvent.id,
                    coalesceKey: `att:${selectedEvent.id}`,
                    patch: { attendees: list },
                  });
                }}
                style={inspectorInputStyle}
              />
            </div>

            {/* Description / Notes */}
            <div>
              <label style={inspectorLabelStyle} htmlFor="ev-desc-input">
                Descrizione
              </label>
              <textarea
                id="ev-desc-input"
                rows={3}
                value={selectedEvent.description}
                placeholder="Note o ordine del giorno..."
                onChange={(e) =>
                  dispatch({
                    type: "UPDATE_EVENT",
                    eventId: selectedEvent.id,
                    coalesceKey: `desc:${selectedEvent.id}`,
                    patch: { description: e.target.value },
                  })
                }
                style={{ ...inspectorInputStyle, resize: "vertical" }}
              />
            </div>

            {/* Inspector Quick NLE & Calendar Actions */}
            <div
              style={{
                marginTop: "auto",
                paddingTop: 12,
                borderTop: "1px solid #232e3d",
                display: "flex",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                onClick={() => dispatch({ type: "DUPLICATE_EVENT", eventId: selectedEvent.id })}
                style={{ ...toolbarBtnStyle, flex: 1 }}
              >
                Duplica
              </button>
              {!selectedEvent.isAllDay && selectedEvent.endMin - selectedEvent.startMin >= 30 && (
                <button
                  type="button"
                  onClick={() => {
                    const mid = Math.round((selectedEvent.startMin + selectedEvent.endMin) / 2);
                    dispatch({
                      type: "BLADE_SPLIT_EVENT",
                      eventId: selectedEvent.id,
                      cutMin: mid,
                    });
                  }}
                  style={{ ...toolbarBtnStyle, flex: 1 }}
                  title="Dividi l'evento in due blocchi uguali (Lametta)"
                >
                  ✂ Dividi in 2
                </button>
              )}
              <button
                type="button"
                onClick={() => dispatch({ type: "DELETE_EVENT", eventId: selectedEvent.id })}
                style={dangerBtnStyle}
              >
                Elimina
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* =================================================================== */}
      {/* BOTTOM NLE STATUS BAR (24px)                                        */}
      {/* =================================================================== */}
      <footer
        style={{
          height: 24,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 14px",
          background: "#0d1118",
          borderTop: "1px solid #1f2937",
          fontSize: 11,
          color: "#64748b",
        }}
      >
        <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          Trascina su una traccia vuota o fai doppio clic per creare un evento • Trascina i bordi{" "}
          <strong style={{ color: "#94a3b8" }}>[ ]</strong> per cambiare durata •{" "}
          <strong style={{ color: "#94a3b8" }}>[Rotellina]</strong> Zoom sul cursore •{" "}
          <strong style={{ color: "#94a3b8" }}>[Shift+Rotellina / Righello]</strong> Scorri nel
          tempo
        </span>
        <span style={{ whiteSpace: "nowrap", color: "#94a3b8" }}>
          {state.lastImportNotice !== null ? `${state.lastImportNotice}  •  ` : ""}
          {visibleInstances.length} eventi in finestra ({state.tracks.length} calendari)
        </span>
      </footer>
    </div>
  );
}

const dividerVertStyle: CSSProperties = {
  width: 1,
  height: 22,
  background: "#263244",
  flexShrink: 0,
};

const toolbarBtnStyle: CSSProperties = {
  padding: "5px 9px",
  borderRadius: 6,
  border: "1px solid #2b384b",
  background: "#1a2230",
  color: "#e2e8f0",
  fontSize: 12,
  fontWeight: 500,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const activeToolBtnStyle: CSSProperties = {
  ...toolbarBtnStyle,
  background: "#1d4ed8",
  border: "1px solid #3b82f6",
  color: "#ffffff",
  fontWeight: 600,
};

const activeAmberBtnStyle: CSSProperties = {
  ...toolbarBtnStyle,
  background: "rgba(245, 158, 11, 0.18)",
  border: "1px solid #f59e0b",
  color: "#fcd34d",
  fontWeight: 600,
};

const iconToolBtnStyle: CSSProperties = {
  padding: "4px 8px",
  borderRadius: 6,
  border: "1px solid #2b384b",
  background: "#1a2230",
  color: "#e2e8f0",
  fontSize: 12.5,
  cursor: "pointer",
};

const disabledIconBtnStyle: CSSProperties = {
  ...iconToolBtnStyle,
  opacity: 0.38,
  cursor: "not-allowed",
};

const presetBtnStyle: CSSProperties = {
  padding: "4px 7px",
  borderRadius: 5,
  border: "1px solid #263244",
  background: "#111722",
  color: "#94a3b8",
  fontSize: 11.5,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const activePresetBtnStyle: CSSProperties = {
  ...presetBtnStyle,
  background: "#1e293b",
  border: "1px solid #60a5fa",
  color: "#f8fafc",
  fontWeight: 600,
};

const primaryCreateBtnStyle: CSSProperties = {
  padding: "5px 11px",
  borderRadius: 6,
  border: "1px solid #3b82f6",
  background: "#2563eb",
  color: "#ffffff",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const primarySmallBtnStyle: CSSProperties = {
  padding: "4px 9px",
  borderRadius: 4,
  border: "1px solid #3b82f6",
  background: "#2563eb",
  color: "#ffffff",
  fontSize: 11.5,
  fontWeight: 600,
  cursor: "pointer",
};

const dangerBtnStyle: CSSProperties = {
  padding: "5px 10px",
  borderRadius: 6,
  border: "1px solid #991b1b",
  background: "#7f1d1d",
  color: "#fecaca",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
};

const inspectorLabelStyle: CSSProperties = {
  display: "block",
  fontSize: 11,
  fontWeight: 600,
  color: "#94a3b8",
  marginBottom: 4,
};

const inspectorInputStyle: CSSProperties = {
  width: "100%",
  padding: "6px 8px",
  borderRadius: 6,
  border: "1px solid #2b384b",
  background: "#0d1219",
  color: "#f1f5f9",
  fontSize: 12.5,
};
