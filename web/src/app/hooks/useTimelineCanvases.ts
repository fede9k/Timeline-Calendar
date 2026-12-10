import { type RefObject, useEffect, useMemo, useState } from "react";
import {
  type DraftEventPreview,
  renderCalendarNavigatorMinimap,
  renderHorizontalCalendarCanvas,
} from "../../adapters/canvas/HorizontalCalendarCanvas";
import { expandEventsInWindow } from "../../domain/calendarModel";
import type { CalendarSessionState } from "../../domain/calendarSession";
import type { MultiTrackLayoutGeometry } from "../../domain/trackLayout";
import { MINIMAP_HEIGHT_PX } from "../nleUiUtils";

export interface UseTimelineCanvasesParams {
  readonly state: CalendarSessionState;
  readonly geometry: MultiTrackLayoutGeometry;
  readonly visibleTrackIdSet: ReadonlySet<string>;
  readonly panoramicBounds: { readonly panoStartMin: number; readonly panoSpanMin: number };
  readonly effectiveScrollTop: number;
  readonly hoveredInstanceId: string | null;
  readonly skimmerMin: number | null;
  readonly activeSnapEdgeMin: number | null;
  readonly bladePreview: { readonly instanceId: string; readonly cutMin: number } | null;
  readonly draftPreview: DraftEventPreview | null;
  readonly liveHUDLabel: string | null;
  readonly mainCanvasContainerRef: RefObject<HTMLDivElement | null>;
  readonly mainCanvasRef: RefObject<HTMLCanvasElement | null>;
  readonly minimapContainerRef: RefObject<HTMLDivElement | null>;
  readonly minimapCanvasRef: RefObject<HTMLCanvasElement | null>;
  readonly trackSidebarScrollRef: RefObject<HTMLDivElement | null>;
}

export function useTimelineCanvases(p: UseTimelineCanvasesParams): {
  readonly canvasSize: { readonly w: number; readonly h: number };
  readonly trackScrollViewportH: number;
} {
  const [canvasSize, setCanvasSize] = useState<{ readonly w: number; readonly h: number }>({
    w: 1024,
    h: 620,
  });
  const [trackScrollViewportH, setTrackScrollViewportH] = useState<number>(538);
  const [minimapWidth, setMinimapWidth] = useState<number>(1024);

  useEffect(() => {
    const mainEl = p.mainCanvasContainerRef.current;
    const miniEl = p.minimapContainerRef.current;
    const scrollEl = p.trackSidebarScrollRef.current;
    if (typeof ResizeObserver === "undefined") return;

    const measure = (): void => {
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
      if (scrollEl !== null) {
        const h = scrollEl.clientHeight || Math.floor(scrollEl.getBoundingClientRect().height);
        if (h > 0) {
          setTrackScrollViewportH(h);
        }
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    if (mainEl !== null) observer.observe(mainEl);
    if (miniEl !== null) observer.observe(miniEl);
    if (scrollEl !== null) observer.observe(scrollEl);
    return () => observer.disconnect();
  }, [
    p.mainCanvasContainerRef,
    p.minimapContainerRef,
    p.state.selectedEventId,
    p.state.tracks,
    p.trackSidebarScrollRef,
  ]);

  const minimapClips = useMemo(() => {
    const visibleTracks = p.state.tracks.filter((t) => t.visible);
    const trackOrderMap = new Map<string, { readonly index: number; readonly color: string }>();
    visibleTracks.forEach((t, idx) => {
      trackOrderMap.set(t.id, { index: idx, color: t.color });
    });
    const expanded = expandEventsInWindow(
      p.state.events,
      p.visibleTrackIdSet,
      p.panoramicBounds.panoStartMin,
      p.panoramicBounds.panoStartMin + p.panoramicBounds.panoSpanMin,
    );
    return expanded.map((inst) => {
      const meta = trackOrderMap.get(inst.trackId) ?? { index: 0, color: "#4C8BF5" };
      return {
        startMin: inst.startMin,
        endMin: inst.endMin,
        color: meta.color,
        trackIndex: meta.index,
      };
    });
  }, [
    p.panoramicBounds.panoSpanMin,
    p.panoramicBounds.panoStartMin,
    p.state.events,
    p.state.tracks,
    p.visibleTrackIdSet,
  ]);

  useEffect(() => {
    const canvas = p.mainCanvasRef.current;
    if (canvas === null) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    renderHorizontalCalendarCanvas(canvas, {
      cssWidth: canvasSize.w,
      cssHeight: canvasSize.h,
      devicePixelRatio: dpr,
      viewportStartMin: p.state.viewportStartMin,
      viewportSpanMin: p.state.viewportSpanMin,
      scrollTopPx: p.effectiveScrollTop,
      todayDayIndex: p.state.todayDayIndex,
      nowEpochMin: p.state.nowEpochMin,
      activeTool: p.state.activeTool,
      searchQuery: p.state.searchQuery,
      selectedEventId: p.state.selectedEventId,
      hoveredInstanceId: p.hoveredInstanceId,
      skimmerMin: p.skimmerMin,
      activeSnapEdgeMin: p.activeSnapEdgeMin,
      bladePreview: p.bladePreview,
      draftPreview: p.draftPreview,
      liveHUDLabel: p.liveHUDLabel,
      geometry: p.geometry,
    });
  }, [
    canvasSize.h,
    canvasSize.w,
    p.activeSnapEdgeMin,
    p.bladePreview,
    p.draftPreview,
    p.effectiveScrollTop,
    p.geometry,
    p.hoveredInstanceId,
    p.liveHUDLabel,
    p.mainCanvasRef,
    p.skimmerMin,
    p.state.activeTool,
    p.state.nowEpochMin,
    p.state.searchQuery,
    p.state.selectedEventId,
    p.state.todayDayIndex,
    p.state.viewportSpanMin,
    p.state.viewportStartMin,
  ]);

  useEffect(() => {
    const canvas = p.minimapCanvasRef.current;
    if (canvas === null) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    renderCalendarNavigatorMinimap(canvas, {
      cssWidth: minimapWidth,
      cssHeight: MINIMAP_HEIGHT_PX,
      devicePixelRatio: dpr,
      panoStartMin: p.panoramicBounds.panoStartMin,
      panoSpanMin: p.panoramicBounds.panoSpanMin,
      viewportStartMin: p.state.viewportStartMin,
      viewportSpanMin: p.state.viewportSpanMin,
      todayDayIndex: p.state.todayDayIndex,
      nowEpochMin: p.state.nowEpochMin,
      clips: minimapClips,
      trackCount: Math.max(1, p.state.tracks.filter((t) => t.visible).length),
    });
  }, [
    minimapClips,
    minimapWidth,
    p.minimapCanvasRef,
    p.panoramicBounds.panoSpanMin,
    p.panoramicBounds.panoStartMin,
    p.state.nowEpochMin,
    p.state.todayDayIndex,
    p.state.tracks,
    p.state.viewportSpanMin,
    p.state.viewportStartMin,
  ]);

  return { canvasSize, trackScrollViewportH };
}
