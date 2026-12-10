import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  canvasXToMinute,
  type DraftEventPreview,
  hitTestHorizontalCalendarCanvas,
} from "../../adapters/canvas/HorizontalCalendarCanvas";
import { adaptiveSnapStepMin } from "../../domain/calendarSession";
import type { PointerInteraction, UseTimelineInteractionsParams } from "./timelineInteractionMath";
import {
  resolveActiveDragMove,
  resolvePointerFinishOutcome,
  resolveWheelViewportAction,
} from "./timelinePointerMove";
import {
  resolveDoubleClickCreate,
  resolveIdleHoverFeedback,
  resolveMainCanvasPointerDown,
} from "./timelinePointerTransitions";
import { useMinimapInteractions } from "./useMinimapInteractions";

export type { UseTimelineInteractionsParams };

export function useTimelineInteractions(p: UseTimelineInteractionsParams) {
  const interactionRef = useRef<PointerInteraction>({ kind: "NONE" });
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

  const thresholdMin = useMemo(
    () => Math.max(3, (7 / Math.max(200, p.canvasSize.w)) * p.state.viewportSpanMin),
    [p.canvasSize.w, p.state.viewportSpanMin],
  );

  const snapEdges = useCallback(
    (excludeId?: string): readonly number[] => {
      const edges = [p.state.nowEpochMin];
      for (const inst of p.visibleInstances) {
        if (inst.masterEventId !== excludeId) edges.push(inst.startMin, inst.endMin);
      }
      return edges;
    },
    [p.state.nowEpochMin, p.visibleInstances],
  );

  const minimap = useMinimapInteractions({
    state: p.state,
    rawDispatch: p.rawDispatch,
    cancelViewportAnimation: p.cancelViewportAnimation,
    minimapCanvasRef: p.minimapCanvasRef,
    panoramicBounds: p.panoramicBounds,
    interactionRef,
  });

  const hitAt = (clientX: number, clientY: number, rect: DOMRect) =>
    hitTestHorizontalCalendarCanvas(
      clientX - rect.left,
      clientY - rect.top,
      p.canvasSize.w,
      p.state.viewportStartMin,
      p.state.viewportSpanMin,
      p.effectiveScrollTop,
      p.geometry,
    );

  const handleMainCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const canvas = p.mainCanvasRef.current;
    if (canvas === null) return;
    p.cancelViewportAnimation();
    const rect = canvas.getBoundingClientRect();
    const out = resolveMainCanvasPointerDown({
      button: e.button,
      clientX: e.clientX,
      offsetX: e.clientX - rect.left,
      canvasWidth: p.canvasSize.w,
      state: p.state,
      hit: hitAt(e.clientX, e.clientY, rect),
    });
    if (out.kind === "DISPATCH") {
      p.dispatch(out.action);
    } else if (out.kind === "START_INTERACTION") {
      canvas.setPointerCapture(e.pointerId);
      if (out.selectEventId !== undefined) {
        p.rawDispatch({ type: "SELECT_EVENT", eventId: out.selectEventId });
      }
      if (out.captureCheckpoint) p.rawDispatch({ type: "CAPTURE_UNDO_CHECKPOINT" });
      interactionRef.current = out.interaction;
      if (out.cursor !== undefined) setCanvasCursor(out.cursor);
    }
  };

  const handleMainCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const canvas = p.mainCanvasRef.current;
    if (canvas === null) return;
    const rect = canvas.getBoundingClientRect();
    const rawMin = canvasXToMinute(
      e.clientX - rect.left,
      p.canvasSize.w,
      p.state.viewportStartMin,
      p.state.viewportSpanMin,
    );
    setSkimmerMin(rawMin);
    const step = adaptiveSnapStepMin(p.state.viewportSpanMin);

    const dragOut = resolveActiveDragMove({
      active: interactionRef.current,
      clientX: e.clientX,
      contentY: e.clientY - rect.top + p.effectiveScrollTop,
      rawMin,
      canvasWidth: p.canvasSize.w,
      viewportSpanMin: p.state.viewportSpanMin,
      snapEnabled: p.state.snapEnabled,
      step,
      thresholdMin,
      snapEdges,
      geometry: p.geometry,
    });

    if (dragOut.kind === "THRESHOLD_WAIT") return;
    if (dragOut.kind === "DISPATCH_LIVE") {
      if (dragOut.nextInteraction !== undefined) interactionRef.current = dragOut.nextInteraction;
      if (dragOut.snappedEdgeMin !== undefined) setActiveSnapEdgeMin(dragOut.snappedEdgeMin);
      if (dragOut.hudLabel !== undefined) setLiveHUDLabel(dragOut.hudLabel);
      p.rawDispatch(dragOut.action);
      return;
    }
    if (dragOut.kind === "UPDATE_DRAFT") {
      interactionRef.current = dragOut.nextInteraction;
      setActiveSnapEdgeMin(dragOut.snappedEdgeMin);
      setDraftPreview(dragOut.draft);
      return;
    }

    const fb = resolveIdleHoverFeedback({
      state: p.state,
      hit: hitAt(e.clientX, e.clientY, rect),
      rawMin,
      step,
    });
    setHoveredInstanceId(fb.hoveredId);
    setBladePreview(fb.blade);
    setCanvasCursor(fb.cursor);
  };

  const finishMainCanvasInteraction = (): void => {
    const out = resolvePointerFinishOutcome(
      interactionRef.current,
      draftPreview,
      p.stateRef.current,
    );
    interactionRef.current = { kind: "NONE" };
    setActiveSnapEdgeMin(null);
    setLiveHUDLabel(null);
    setDraftPreview(null);
    if (out.kind === "DISCARD_CHECKPOINT") {
      p.rawDispatch({ type: "DISCARD_LAST_CHECKPOINT_IF_UNCHANGED" });
      setCanvasCursor("default");
    } else if (out.kind === "SYNC_BACKEND") {
      p.syncSnapshotToBackend(out.snapshot.tracks, out.snapshot.events);
      setCanvasCursor("default");
    } else if (out.kind === "DISPATCH") {
      p.dispatch(out.action, out.focusTitle);
    } else if (out.resetCursor) {
      setCanvasCursor("default");
    }
  };

  const handleMainCanvasLeave = (): void => {
    if (interactionRef.current.kind !== "NONE") return;
    setSkimmerMin(null);
    setHoveredInstanceId(null);
    setBladePreview(null);
  };

  const handleMainCanvasDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>): void => {
    const canvas = p.mainCanvasRef.current;
    if (canvas === null) return;
    const action = resolveDoubleClickCreate(
      p.state,
      hitAt(e.clientX, e.clientY, canvas.getBoundingClientRect()),
    );
    if (action !== null) p.dispatch(action, true);
  };

  const handleMainCanvasWheel = (e: ReactWheelEvent<HTMLCanvasElement>): void => {
    e.preventDefault();
    p.cancelViewportAnimation();
    const canvas = p.mainCanvasRef.current;
    if (canvas === null) return;
    if (e.altKey && p.maxScrollTop > 0) {
      p.setScrollTopPx((prev) => Math.max(0, Math.min(p.maxScrollTop, prev + e.deltaY)));
      return;
    }
    const rect = canvas.getBoundingClientRect();
    p.rawDispatch(
      resolveWheelViewportAction({
        shiftKey: e.shiftKey,
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        clientX: e.clientX,
        rectLeft: rect.left,
        rectWidth: rect.width,
        canvasWidth: p.canvasSize.w,
        viewportSpanMin: p.state.viewportSpanMin,
      }),
    );
  };

  return {
    skimmerMin,
    hoveredInstanceId,
    activeSnapEdgeMin,
    bladePreview,
    draftPreview,
    liveHUDLabel,
    canvasCursor,
    handleMainCanvasPointerDown,
    handleMainCanvasPointerMove,
    finishMainCanvasInteraction,
    handleMainCanvasLeave,
    handleMainCanvasDoubleClick,
    handleMainCanvasWheel,
    ...minimap,
  };
}
