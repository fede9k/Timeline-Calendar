import {
  type Dispatch,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  type CalendarSessionAction,
  type CalendarSessionState,
  MAX_VIEWPORT_SPAN_MIN,
  MIN_VIEWPORT_SPAN_MIN,
} from "../../domain/calendarSession";
import type { PointerInteraction } from "./timelineInteractionMath";

export interface UseMinimapInteractionsParams {
  readonly state: CalendarSessionState;
  readonly rawDispatch: Dispatch<CalendarSessionAction>;
  readonly cancelViewportAnimation: () => void;
  readonly minimapCanvasRef: RefObject<HTMLCanvasElement | null>;
  readonly panoramicBounds: { readonly panoStartMin: number; readonly panoSpanMin: number };
  readonly interactionRef: MutableRefObject<PointerInteraction>;
}

export function useMinimapInteractions({
  state,
  rawDispatch,
  cancelViewportAnimation,
  minimapCanvasRef,
  panoramicBounds,
  interactionRef,
}: UseMinimapInteractionsParams) {
  const handleMinimapPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const canvas = minimapCanvasRef.current;
    if (canvas === null) return;
    cancelViewportAnimation();
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const ox = e.clientX - rect.left;
    const w = Math.max(1, rect.width);
    const toMiniX = (m: number): number =>
      ((m - panoramicBounds.panoStartMin) / panoramicBounds.panoSpanMin) * w;
    const lx1 = toMiniX(state.viewportStartMin);
    const lx2 = toMiniX(state.viewportStartMin + state.viewportSpanMin);
    const mode =
      Math.abs(ox - lx1) <= 7 ? "RESIZE_LEFT" : Math.abs(ox - lx2) <= 7 ? "RESIZE_RIGHT" : "MOVE";
    let start = state.viewportStartMin;
    if (mode === "MOVE" && (ox < lx1 || ox > lx2)) {
      start = Math.round(
        panoramicBounds.panoStartMin +
          (ox / w) * panoramicBounds.panoSpanMin -
          state.viewportSpanMin / 2,
      );
      rawDispatch({
        type: "SET_VIEWPORT",
        viewportStartMin: start,
        viewportSpanMin: state.viewportSpanMin,
      });
    }
    interactionRef.current = {
      kind: "MINIMAP_DRAG",
      mode,
      startClientX: e.clientX,
      initialStartMin: start,
      initialEndMin: start + state.viewportSpanMin,
      panoSpanMin: panoramicBounds.panoSpanMin,
      minimapWidth: w,
    };
  };

  const handleMinimapPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (interactionRef.current.kind === "MINIMAP_DRAG") {
      rawDispatch({
        type: "SET_VIEWPORT",
        ...computeMinimapDragViewport(interactionRef.current, e.clientX),
      });
    }
  };

  const handleMinimapPointerUp = (): void => {
    if (interactionRef.current.kind === "MINIMAP_DRAG") {
      interactionRef.current = { kind: "NONE" };
    }
  };

  return {
    handleMinimapPointerDown,
    handleMinimapPointerMove,
    handleMinimapPointerUp,
  };
}

function computeMinimapDragViewport(
  active: Extract<PointerInteraction, { readonly kind: "MINIMAP_DRAG" }>,
  clientX: number,
): { readonly viewportStartMin: number; readonly viewportSpanMin: number } {
  const deltaMin = ((clientX - active.startClientX) / active.minimapWidth) * active.panoSpanMin;
  if (active.mode === "MOVE") {
    return {
      viewportStartMin: active.initialStartMin + deltaMin,
      viewportSpanMin: active.initialEndMin - active.initialStartMin,
    };
  }
  if (active.mode === "RESIZE_LEFT") {
    const start = Math.max(
      active.initialEndMin - MAX_VIEWPORT_SPAN_MIN,
      Math.min(active.initialEndMin - MIN_VIEWPORT_SPAN_MIN, active.initialStartMin + deltaMin),
    );
    return { viewportStartMin: start, viewportSpanMin: active.initialEndMin - start };
  }
  const end = Math.min(
    active.initialStartMin + MAX_VIEWPORT_SPAN_MIN,
    Math.max(active.initialStartMin + MIN_VIEWPORT_SPAN_MIN, active.initialEndMin + deltaMin),
  );
  return {
    viewportStartMin: active.initialStartMin,
    viewportSpanMin: end - active.initialStartMin,
  };
}
