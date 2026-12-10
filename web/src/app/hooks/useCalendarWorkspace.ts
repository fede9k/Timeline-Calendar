import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { computePanoramicBounds } from "../../adapters/canvas/HorizontalCalendarCanvas";
import { type CalendarEvent, expandEventsInWindow } from "../../domain/calendarModel";
import {
  applyCalendarAction,
  type CalendarSessionAction,
  type CalendarSessionState,
  createCalendarSession,
} from "../../domain/calendarSession";
import { MINUTES_PER_DAY } from "../../domain/civilTime";
import { computeMultiTrackGeometry } from "../../domain/trackLayout";
import {
  computeCenteredPresetViewport,
  computeFocusedEventViewportStartMin,
  computeJumpTodayStartMin,
  readCurrentWallClock,
  triggerIcsDownload,
} from "../nleUiUtils";
import { shouldPersistCalendarAction, useCalendarBackendSync } from "./useCalendarBackendSync";
import { useNleGlobalShortcuts } from "./useNleGlobalShortcuts";
import { useTimelineCanvases } from "./useTimelineCanvases";
import { useTimelineInteractions } from "./useTimelineInteractions";
import { useViewportTransition } from "./useViewportTransition";

export function useCalendarWorkspace(initialState?: CalendarSessionState) {
  const [state, rawDispatch] = useReducer(
    applyCalendarAction,
    initialState,
    (provided) => provided ?? createCalendarSession(readCurrentWallClock()),
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  const [scrollTopPx, setScrollTopPx] = useState(0);
  const [isAddingTrack, setIsAddingTrack] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [canvasBoxSize, setCanvasBoxSize] = useState({ w: 1024, h: 620, scrollH: 538 });

  const mainCanvasContainerRef = useRef<HTMLDivElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapContainerRef = useRef<HTMLDivElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackSidebarScrollRef = useRef<HTMLDivElement | null>(null);
  const inspectorTitleRef = useRef<HTMLInputElement | null>(null);
  const focusTitleNextRef = useRef(false);

  const { syncStatus, syncSnapshotToBackend } = useCalendarBackendSync(stateRef, rawDispatch);
  const { animateViewportTo, cancelViewportAnimation } = useViewportTransition(
    stateRef,
    rawDispatch,
  );

  const dispatch = useCallback(
    (action: CalendarSessionAction, shouldFocusTitle: boolean = false) => {
      if (shouldFocusTitle) focusTitleNextRef.current = true;
      const next = applyCalendarAction(stateRef.current, action);
      stateRef.current = next;
      rawDispatch(action);
      if (shouldPersistCalendarAction(action)) syncSnapshotToBackend(next.tracks, next.events);
    },
    [syncSnapshotToBackend],
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      const c = readCurrentWallClock();
      rawDispatch({ type: "TICK_NOW", todayDayIndex: c.todayDayIndex, nowEpochMin: c.nowEpochMin });
    }, 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (focusTitleNextRef.current && state.selectedEventId !== null) {
      focusTitleNextRef.current = false;
      window.requestAnimationFrame(() => {
        inspectorTitleRef.current?.focus();
        inspectorTitleRef.current?.select();
      });
    }
  }, [state.selectedEventId]);

  const handleJumpToday = useCallback(() => {
    const c = readCurrentWallClock();
    rawDispatch({ type: "TICK_NOW", todayDayIndex: c.todayDayIndex, nowEpochMin: c.nowEpochMin });
    const span = stateRef.current.viewportSpanMin;
    animateViewportTo(computeJumpTodayStartMin(c.todayDayIndex, c.nowEpochMin, span), span);
  }, [animateViewportTo]);

  const handleSelectScalePreset = useCallback(
    (spanMin: number) => {
      const cur = stateRef.current;
      const t = computeCenteredPresetViewport(cur.viewportStartMin, cur.viewportSpanMin, spanMin);
      animateViewportTo(t.viewportStartMin, t.viewportSpanMin);
    },
    [animateViewportTo],
  );

  useNleGlobalShortcuts({
    selectedEventId: state.selectedEventId,
    isCommandPaletteOpen,
    onToggleCommandPalette: () => setIsCommandPaletteOpen((v) => !v),
    onCloseOverlays: () => {
      setIsCommandPaletteOpen(false);
      setIsAddingTrack(false);
      dispatch({ type: "SELECT_EVENT", eventId: null });
    },
    onJumpToday: handleJumpToday,
    dispatch,
  });

  const visibleTrackIdSet = useMemo(
    () => new Set(state.tracks.filter((t) => t.visible).map((t) => t.id)),
    [state.tracks],
  );
  const winPadStart = state.viewportStartMin - MINUTES_PER_DAY;
  const winPadEnd = state.viewportStartMin + state.viewportSpanMin + MINUTES_PER_DAY;
  const visibleInstances = useMemo(
    () => expandEventsInWindow(state.events, visibleTrackIdSet, winPadStart, winPadEnd),
    [state.events, visibleTrackIdSet, winPadEnd, winPadStart],
  );
  const geometry = useMemo(
    () => computeMultiTrackGeometry(state.tracks, visibleInstances),
    [state.tracks, visibleInstances],
  );
  const panoramicBounds = useMemo(
    () => computePanoramicBounds(state.viewportStartMin, state.viewportSpanMin),
    [state.viewportSpanMin, state.viewportStartMin],
  );

  const pinnedH = geometry.allDayTopY + geometry.allDayHeightPx;
  const visibleTrackH = Math.max(1, Math.min(canvasBoxSize.h - pinnedH, canvasBoxSize.scrollH));
  const maxScrollTop = Math.max(0, geometry.totalContentHeightPx - pinnedH - visibleTrackH);
  const effectiveScrollTop = Math.min(scrollTopPx, maxScrollTop);

  useEffect(() => {
    if (trackSidebarScrollRef.current !== null)
      trackSidebarScrollRef.current.scrollTop = effectiveScrollTop;
  }, [effectiveScrollTop]);

  const interactions = useTimelineInteractions({
    state,
    stateRef,
    rawDispatch,
    dispatch,
    syncSnapshotToBackend,
    cancelViewportAnimation,
    mainCanvasRef,
    minimapCanvasRef,
    canvasSize: canvasBoxSize,
    effectiveScrollTop,
    maxScrollTop,
    setScrollTopPx,
    geometry,
    visibleInstances,
    panoramicBounds,
  });

  const { canvasSize, trackScrollViewportH } = useTimelineCanvases({
    state,
    geometry,
    visibleTrackIdSet,
    panoramicBounds,
    effectiveScrollTop,
    hoveredInstanceId: interactions.hoveredInstanceId,
    skimmerMin: interactions.skimmerMin,
    activeSnapEdgeMin: interactions.activeSnapEdgeMin,
    bladePreview: interactions.bladePreview,
    draftPreview: interactions.draftPreview,
    liveHUDLabel: interactions.liveHUDLabel,
    mainCanvasContainerRef,
    mainCanvasRef,
    minimapContainerRef,
    minimapCanvasRef,
    trackSidebarScrollRef,
  });

  useEffect(() => {
    setCanvasBoxSize((prev) =>
      prev.w === canvasSize.w && prev.h === canvasSize.h && prev.scrollH === trackScrollViewportH
        ? prev
        : { w: canvasSize.w, h: canvasSize.h, scrollH: trackScrollViewportH },
    );
  }, [canvasSize, trackScrollViewportH]);

  const selectedEvent = useMemo(
    () => state.events.find((ev) => ev.id === state.selectedEventId),
    [state.events, state.selectedEventId],
  );

  const trackEventCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ev of state.events) counts.set(ev.trackId, (counts.get(ev.trackId) ?? 0) + 1);
    return counts;
  }, [state.events]);

  const handleQuickCreateEvent = (title: string = "Nuovo evento"): void => {
    const tr = state.tracks.find((t) => t.visible) ?? state.tracks[0];
    const s = Math.round((state.viewportStartMin + state.viewportSpanMin * 0.35) / 30) * 30;
    dispatch(
      {
        type: "CREATE_EVENT",
        trackId: tr?.id ?? "cal-work",
        title,
        startMin: s,
        endMin: s + 60,
        isAllDay: false,
      },
      true,
    );
  };

  const handleFocusEvent = (ev: CalendarEvent): void => {
    const tr = state.tracks.find((t) => t.id === ev.trackId);
    if (tr !== undefined && !tr.visible)
      dispatch({ type: "TOGGLE_TRACK_VISIBILITY", trackId: tr.id });
    dispatch({ type: "SELECT_EVENT", eventId: ev.id });
    const nextStart = computeFocusedEventViewportStartMin(ev, state.viewportSpanMin);
    animateViewportTo(nextStart, state.viewportSpanMin);
  };

  return {
    state,
    rawDispatch,
    dispatch,
    syncStatus,
    geometry,
    visibleInstances,
    selectedEvent,
    trackEventCounts,
    isAddingTrack,
    setIsAddingTrack,
    isCommandPaletteOpen,
    setIsCommandPaletteOpen,
    setScrollTopPx,
    mainCanvasContainerRef,
    mainCanvasRef,
    minimapContainerRef,
    minimapCanvasRef,
    trackSidebarScrollRef,
    inspectorTitleRef,
    interactions,
    animateViewportTo,
    cancelViewportAnimation,
    handleJumpToday,
    handleSelectScalePreset,
    handleQuickCreateEvent,
    handleExportIcs: () => triggerIcsDownload(state.tracks, state.events),
    handleFocusEvent,
  };
}
