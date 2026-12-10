import type { DraftEventPreview } from "../../adapters/canvas/HorizontalCalendarCanvas";
import type {
  CalendarDataSnapshot,
  CalendarSessionAction,
  CalendarSessionState,
} from "../../domain/calendarSession";
import type { MultiTrackLayoutGeometry } from "../../domain/trackLayout";
import {
  computeDraftPreview,
  computeMoveClipUpdate,
  computeTrimUpdate,
  type PointerInteraction,
} from "./timelineInteractionMath";

export type ActiveDragMoveOutcome =
  | { readonly kind: "NOT_DRAGGING" }
  | { readonly kind: "THRESHOLD_WAIT" }
  | {
      readonly kind: "DISPATCH_LIVE";
      readonly nextInteraction?: PointerInteraction;
      readonly action: CalendarSessionAction;
      readonly snappedEdgeMin?: number | null;
      readonly hudLabel?: string;
    }
  | {
      readonly kind: "UPDATE_DRAFT";
      readonly nextInteraction: PointerInteraction;
      readonly snappedEdgeMin: number | null;
      readonly draft: DraftEventPreview;
    };

export function resolveActiveDragMove(params: {
  readonly active: PointerInteraction;
  readonly clientX: number;
  readonly clientY?: number;
  readonly contentY: number;
  readonly rawMin: number;
  readonly canvasWidth: number;
  readonly viewportSpanMin: number;
  readonly snapEnabled: boolean;
  readonly step: number;
  readonly thresholdMin: number;
  readonly snapEdges: (excludeId?: string) => readonly number[];
  readonly geometry: MultiTrackLayoutGeometry;
}): ActiveDragMoveOutcome {
  const {
    active,
    clientX,
    clientY,
    contentY,
    rawMin,
    canvasWidth,
    viewportSpanMin,
    snapEnabled,
    step,
    thresholdMin,
    snapEdges,
    geometry,
  } = params;

  if (active.kind === "PAN") {
    const delta = -((clientX - active.startClientX) / Math.max(1, canvasWidth)) * viewportSpanMin;
    return {
      kind: "DISPATCH_LIVE",
      action: {
        type: "SET_VIEWPORT",
        viewportStartMin: active.initialViewportStartMin + delta,
        viewportSpanMin,
      },
    };
  }

  if (active.kind === "TRIM_START" || active.kind === "TRIM_END") {
    const edge = active.kind === "TRIM_START" ? "START" : "END";
    const bound = active.kind === "TRIM_START" ? active.fixedEndMin : active.fixedStartMin;
    const occOff = active.occurrenceOffsetMin ?? 0;
    const res = computeTrimUpdate(
      edge,
      bound,
      active.isAllDay,
      rawMin,
      snapEnabled,
      step,
      snapEdges(active.eventId),
      thresholdMin,
    );
    return {
      kind: "DISPATCH_LIVE",
      snappedEdgeMin: res.snappedEdgeMin,
      hudLabel: res.hudLabel,
      action: {
        type: "LIVE_MOVE_OR_TRIM_EVENT",
        eventId: active.eventId,
        startMin: res.startMin - occOff,
        endMin: res.endMin - occOff,
      },
    };
  }

  if (active.kind === "MOVE_CLIP") {
    const dy = clientY !== undefined ? clientY - (active.startClientY ?? clientY) : 0;
    if (!active.hasMoved && Math.hypot(clientX - active.startClientX, dy) < 3) {
      return { kind: "THRESHOLD_WAIT" };
    }
    const occOff = active.occurrenceOffsetMin ?? 0;
    const res = computeMoveClipUpdate(
      active,
      rawMin,
      contentY,
      snapEnabled,
      step,
      snapEdges(active.eventId),
      thresholdMin,
      geometry,
    );
    return {
      kind: "DISPATCH_LIVE",
      nextInteraction: { ...active, hasMoved: true },
      snappedEdgeMin: res.snappedEdgeMin,
      hudLabel: res.hudLabel,
      action: {
        type: "LIVE_MOVE_OR_TRIM_EVENT",
        eventId: active.eventId,
        startMin: res.startMin - occOff,
        endMin: res.endMin - occOff,
        ...(res.trackId !== undefined ? { trackId: res.trackId } : {}),
      },
    };
  }

  if (active.kind === "CREATE_DRAFT") {
    if (!active.isDragging && Math.abs(clientX - active.startClientX) < 6) {
      return { kind: "THRESHOLD_WAIT" };
    }
    const res = computeDraftPreview(active, rawMin, snapEnabled, step, snapEdges(), thresholdMin);
    return {
      kind: "UPDATE_DRAFT",
      nextInteraction: { ...active, isDragging: true },
      snappedEdgeMin: res.snappedEdgeMin,
      draft: res.draft,
    };
  }

  return { kind: "NOT_DRAGGING" };
}

export function resolvePointerFinishOutcome(
  active: PointerInteraction,
  draft: DraftEventPreview | null,
  currentState: CalendarSessionState,
):
  | { readonly kind: "NONE"; readonly resetCursor: boolean }
  | { readonly kind: "DISCARD_CHECKPOINT" }
  | { readonly kind: "SYNC_BACKEND"; readonly snapshot: CalendarDataSnapshot }
  | {
      readonly kind: "DISPATCH";
      readonly action: CalendarSessionAction;
      readonly focusTitle: boolean;
    } {
  if (active.kind === "MOVE_CLIP" || active.kind === "TRIM_START" || active.kind === "TRIM_END") {
    const prev = currentState.past[currentState.past.length - 1];
    const unchanged =
      (active.kind === "MOVE_CLIP" && !active.hasMoved) ||
      (prev !== undefined && prev.events === currentState.events);
    if (unchanged) return { kind: "DISCARD_CHECKPOINT" };
    return {
      kind: "SYNC_BACKEND",
      snapshot: { tracks: currentState.tracks, events: currentState.events },
    };
  }
  if (active.kind === "CREATE_DRAFT") {
    if (active.isDragging && draft !== null) {
      return {
        kind: "DISPATCH",
        focusTitle: true,
        action: {
          type: "CREATE_EVENT",
          trackId: draft.trackId,
          title: "Nuovo evento",
          startMin: draft.startMin,
          endMin: draft.endMin,
          isAllDay: draft.isAllDay,
        },
      };
    }
    return {
      kind: "DISPATCH",
      focusTitle: false,
      action: { type: "SELECT_EVENT", eventId: null },
    };
  }
  return { kind: "NONE", resetCursor: active.kind === "PAN" };
}

export function resolveWheelViewportAction(params: {
  readonly shiftKey: boolean;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly clientX: number;
  readonly rectLeft: number;
  readonly rectWidth: number;
  readonly canvasWidth: number;
  readonly viewportSpanMin: number;
}): CalendarSessionAction {
  const { shiftKey, deltaX, deltaY, clientX, rectLeft, rectWidth, canvasWidth, viewportSpanMin } =
    params;
  if (shiftKey || Math.abs(deltaX) > Math.abs(deltaY)) {
    const rawPx = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
    return {
      type: "PAN_VIEWPORT",
      deltaMin: (rawPx / Math.max(200, canvasWidth)) * viewportSpanMin * 0.65,
    };
  }
  const anchorRatio = Math.max(0, Math.min(1, (clientX - rectLeft) / Math.max(1, rectWidth)));
  return { type: "ZOOM_AT_RATIO", factor: deltaY > 0 ? 1.16 : 0.86, anchorRatio };
}
