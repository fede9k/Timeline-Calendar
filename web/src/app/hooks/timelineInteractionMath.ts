import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import type {
  CanvasHitTarget,
  DraftEventPreview,
} from "../../adapters/canvas/HorizontalCalendarCanvas";
import type { ExpandedCalendarInstance } from "../../domain/calendarModel";
import type { CalendarSessionAction, CalendarSessionState } from "../../domain/calendarSession";
import {
  formatDurationBadgeItalian,
  formatEventTimeRangeItalian,
  MINUTES_PER_DAY,
} from "../../domain/civilTime";
import { type MultiTrackLayoutGeometry, snapTimelineMinute } from "../../domain/trackLayout";

export interface UseTimelineInteractionsParams {
  readonly state: CalendarSessionState;
  readonly stateRef: MutableRefObject<CalendarSessionState>;
  readonly rawDispatch: Dispatch<CalendarSessionAction>;
  readonly dispatch: (action: CalendarSessionAction, focusInspectorTitle?: boolean) => void;
  readonly syncSnapshotToBackend: (
    tracks: CalendarSessionState["tracks"],
    events: CalendarSessionState["events"],
  ) => void;
  readonly cancelViewportAnimation: () => void;
  readonly mainCanvasRef: RefObject<HTMLCanvasElement | null>;
  readonly minimapCanvasRef: RefObject<HTMLCanvasElement | null>;
  readonly canvasSize: { readonly w: number; readonly h: number };
  readonly effectiveScrollTop: number;
  readonly maxScrollTop: number;
  readonly setScrollTopPx: Dispatch<SetStateAction<number>>;
  readonly geometry: MultiTrackLayoutGeometry;
  readonly visibleInstances: readonly ExpandedCalendarInstance[];
  readonly panoramicBounds: { readonly panoStartMin: number; readonly panoSpanMin: number };
}

export type PointerInteraction =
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
      readonly occurrenceOffsetMin?: number;
      readonly startClientX: number;
      readonly startClientY?: number;
      readonly hasMoved: boolean;
    }
  | {
      readonly kind: "TRIM_START";
      readonly eventId: string;
      readonly isAllDay: boolean;
      readonly fixedEndMin: number;
      readonly occurrenceOffsetMin?: number;
    }
  | {
      readonly kind: "TRIM_END";
      readonly eventId: string;
      readonly isAllDay: boolean;
      readonly fixedStartMin: number;
      readonly occurrenceOffsetMin?: number;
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

export interface LiveTrimOrMoveResult {
  readonly startMin: number;
  readonly endMin: number;
  readonly trackId?: string;
  readonly snappedEdgeMin: number | null;
  readonly hudLabel: string;
}

export function computeTrimUpdate(
  edge: "START" | "END",
  fixedBoundMin: number,
  isAllDay: boolean,
  rawMin: number,
  snapEnabled: boolean,
  step: number,
  candidates: readonly number[],
  thresholdMin: number,
): LiveTrimOrMoveResult {
  if (isAllDay) {
    const startMin =
      edge === "START"
        ? Math.min(
            fixedBoundMin - MINUTES_PER_DAY,
            Math.floor(rawMin / MINUTES_PER_DAY) * MINUTES_PER_DAY,
          )
        : fixedBoundMin;
    const endMin =
      edge === "END"
        ? Math.max(
            fixedBoundMin + MINUTES_PER_DAY,
            Math.ceil(rawMin / MINUTES_PER_DAY) * MINUTES_PER_DAY,
          )
        : fixedBoundMin;
    return {
      startMin,
      endMin,
      snappedEdgeMin: null,
      hudLabel: formatEventTimeRangeItalian(startMin, endMin, true),
    };
  }
  const snapped = snapTimelineMinute(rawMin, snapEnabled, step, candidates, thresholdMin);
  const startMin = edge === "START" ? Math.min(fixedBoundMin - 15, snapped.minute) : fixedBoundMin;
  const endMin = edge === "END" ? Math.max(fixedBoundMin + 15, snapped.minute) : fixedBoundMin;
  const rangeText = formatEventTimeRangeItalian(startMin, endMin, false);
  const durText = formatDurationBadgeItalian(endMin - startMin);
  return {
    startMin,
    endMin,
    snappedEdgeMin: snapped.snappedEdgeMin,
    hudLabel: `${rangeText} (${durText})`,
  };
}

export function computeMoveClipUpdate(
  active: Extract<PointerInteraction, { readonly kind: "MOVE_CLIP" }>,
  rawMin: number,
  contentY: number,
  snapEnabled: boolean,
  step: number,
  candidates: readonly number[],
  thresholdMin: number,
  geometry: MultiTrackLayoutGeometry,
): LiveTrimOrMoveResult {
  if (active.isAllDay) {
    const startMin =
      Math.round((rawMin - active.grabOffsetMin) / MINUTES_PER_DAY) * MINUTES_PER_DAY;
    const endMin = startMin + active.durationMin;
    return {
      startMin,
      endMin,
      snappedEdgeMin: null,
      hudLabel: formatEventTimeRangeItalian(startMin, endMin, true),
    };
  }
  const desiredStart = rawMin - active.grabOffsetMin;
  const startSnap = snapTimelineMinute(desiredStart, snapEnabled, step, candidates, thresholdMin);
  const endSnap = snapTimelineMinute(
    desiredStart + active.durationMin,
    snapEnabled,
    step,
    candidates,
    thresholdMin,
  );
  let startMin = startSnap.minute;
  let snappedEdgeMin = startSnap.snappedEdgeMin;
  if (snappedEdgeMin === null && endSnap.snappedEdgeMin !== null) {
    startMin = endSnap.minute - active.durationMin;
    snappedEdgeMin = endSnap.snappedEdgeMin;
  }
  const endMin = startMin + active.durationMin;
  const row = geometry.trackRows.find((r) => contentY >= r.topY && contentY < r.topY + r.heightPx);
  return {
    startMin,
    endMin,
    ...(row !== undefined ? { trackId: row.track.id } : {}),
    snappedEdgeMin,
    hudLabel: formatEventTimeRangeItalian(startMin, endMin, false),
  };
}

export function computeDraftPreview(
  active: Extract<PointerInteraction, { readonly kind: "CREATE_DRAFT" }>,
  rawMin: number,
  snapEnabled: boolean,
  step: number,
  candidates: readonly number[],
  thresholdMin: number,
): { readonly draft: DraftEventPreview; readonly snappedEdgeMin: number | null } {
  if (active.isAllDay) {
    const curDay = Math.floor(rawMin / MINUTES_PER_DAY) * MINUTES_PER_DAY;
    const startMin = Math.min(active.anchorMin, curDay);
    const endMin = Math.max(active.anchorMin, curDay) + MINUTES_PER_DAY;
    return {
      snappedEdgeMin: null,
      draft: {
        trackId: active.trackId,
        isAllDay: true,
        startMin,
        endMin,
        color: active.trackColor,
      },
    };
  }
  const snapped = snapTimelineMinute(rawMin, snapEnabled, step, candidates, thresholdMin);
  const startMin = Math.min(active.anchorMin, snapped.minute);
  const endMin = Math.max(
    startMin + Math.max(15, step),
    Math.max(active.anchorMin, snapped.minute),
  );
  return {
    snappedEdgeMin: snapped.snappedEdgeMin,
    draft: { trackId: active.trackId, isAllDay: false, startMin, endMin, color: active.trackColor },
  };
}

export function cursorForHoverHit(hit: CanvasHitTarget): string {
  if (hit.kind === "CLIP_TRIM_START" || hit.kind === "CLIP_TRIM_END") return "ew-resize";
  if (hit.kind === "CLIP_BODY") return "pointer";
  if (hit.kind === "RULER") return "grab";
  if (hit.kind === "EMPTY_TRACK" || hit.kind === "EMPTY_ALL_DAY") return "crosshair";
  return "default";
}
