import type { CanvasHitTarget } from "../../adapters/canvas/HorizontalCalendarCanvas";
import { canvasXToMinute } from "../../adapters/canvas/HorizontalCalendarCanvas";
import {
  adaptiveSnapStepMin,
  type CalendarSessionAction,
  type CalendarSessionState,
} from "../../domain/calendarSession";
import { MINUTES_PER_DAY } from "../../domain/civilTime";
import { snapTimelineMinute } from "../../domain/trackLayout";
import { cursorForHoverHit, type PointerInteraction } from "./timelineInteractionMath";

export type PointerDownOutcome =
  | { readonly kind: "NOOP" }
  | {
      readonly kind: "DISPATCH";
      readonly action: CalendarSessionAction;
    }
  | {
      readonly kind: "START_INTERACTION";
      readonly interaction: PointerInteraction;
      readonly cursor?: string;
      readonly selectEventId?: string;
      readonly captureCheckpoint?: boolean;
    };

export function resolveMainCanvasPointerDown(params: {
  readonly button: number;
  readonly clientX: number;
  readonly clientY?: number;
  readonly offsetX: number;
  readonly canvasWidth: number;
  readonly state: CalendarSessionState;
  readonly hit: CanvasHitTarget;
}): PointerDownOutcome {
  const { button, clientX, clientY = 0, offsetX, canvasWidth, state, hit } = params;

  if (button === 1 || state.activeTool === "HAND") {
    return {
      kind: "START_INTERACTION",
      interaction: {
        kind: "PAN",
        startClientX: clientX,
        initialViewportStartMin: state.viewportStartMin,
      },
      cursor: "grabbing",
    };
  }
  if (button !== 0) {
    return { kind: "NOOP" };
  }

  if (hit.kind === "RULER") {
    return {
      kind: "START_INTERACTION",
      interaction: {
        kind: "PAN",
        startClientX: clientX,
        initialViewportStartMin: state.viewportStartMin,
      },
      cursor: "grabbing",
    };
  }

  if (state.activeTool === "BLADE") {
    const isClip =
      hit.kind === "CLIP_BODY" || hit.kind === "CLIP_TRIM_START" || hit.kind === "CLIP_TRIM_END";
    if (!isClip || hit.clip.instance.isAllDay) {
      return { kind: "NOOP" };
    }
    const ev = state.events.find((x) => x.id === hit.clip.instance.masterEventId);
    if (ev === undefined) {
      return { kind: "NOOP" };
    }
    const rawMin = canvasXToMinute(
      offsetX,
      canvasWidth,
      state.viewportStartMin,
      state.viewportSpanMin,
    );
    const step = adaptiveSnapStepMin(state.viewportSpanMin);
    const viewportCutMin = snapTimelineMinute(rawMin, state.snapEnabled, step, [], 0).minute;
    const occurrenceOffsetMin = hit.clip.instance.startMin - ev.startMin;
    return {
      kind: "DISPATCH",
      action: {
        type: "BLADE_SPLIT_EVENT",
        eventId: ev.id,
        cutMin: viewportCutMin - occurrenceOffsetMin,
      },
    };
  }

  if (hit.kind === "CLIP_TRIM_START" || hit.kind === "CLIP_TRIM_END" || hit.kind === "CLIP_BODY") {
    const ev = state.events.find((x) => x.id === hit.clip.instance.masterEventId);
    if (ev === undefined) {
      return { kind: "NOOP" };
    }
    const occurrenceOffsetMin = hit.clip.instance.startMin - ev.startMin;
    if (hit.kind === "CLIP_TRIM_START") {
      return {
        kind: "START_INTERACTION",
        selectEventId: ev.id,
        captureCheckpoint: true,
        cursor: "ew-resize",
        interaction: {
          kind: "TRIM_START",
          eventId: ev.id,
          isAllDay: ev.isAllDay,
          fixedEndMin: hit.clip.instance.endMin,
          occurrenceOffsetMin,
        },
      };
    }
    if (hit.kind === "CLIP_TRIM_END") {
      return {
        kind: "START_INTERACTION",
        selectEventId: ev.id,
        captureCheckpoint: true,
        cursor: "ew-resize",
        interaction: {
          kind: "TRIM_END",
          eventId: ev.id,
          isAllDay: ev.isAllDay,
          fixedStartMin: hit.clip.instance.startMin,
          occurrenceOffsetMin,
        },
      };
    }
    const clickMin = canvasXToMinute(
      offsetX,
      canvasWidth,
      state.viewportStartMin,
      state.viewportSpanMin,
    );
    return {
      kind: "START_INTERACTION",
      selectEventId: ev.id,
      captureCheckpoint: true,
      cursor: "grabbing",
      interaction: {
        kind: "MOVE_CLIP",
        eventId: ev.id,
        isAllDay: ev.isAllDay,
        durationMin: Math.max(15, ev.endMin - ev.startMin),
        grabOffsetMin: clickMin - hit.clip.instance.startMin,
        occurrenceOffsetMin,
        startClientX: clientX,
        startClientY: clientY,
        hasMoved: false,
      },
    };
  }

  if (hit.kind === "EMPTY_TRACK" || hit.kind === "EMPTY_ALL_DAY") {
    const step = adaptiveSnapStepMin(state.viewportSpanMin);
    const tr =
      hit.kind === "EMPTY_TRACK"
        ? hit.track
        : (state.tracks.find((t) => t.visible) ?? state.tracks[0]);
    const isAllDay = hit.kind === "EMPTY_ALL_DAY";
    const anchorMin = isAllDay
      ? Math.floor(hit.minute / MINUTES_PER_DAY) * MINUTES_PER_DAY
      : state.snapEnabled
        ? Math.floor(hit.minute / step) * step
        : Math.round(hit.minute);
    return {
      kind: "START_INTERACTION",
      interaction: {
        kind: "CREATE_DRAFT",
        trackId: tr?.id ?? "cal-work",
        trackColor: tr?.color ?? "#4C8BF5",
        isAllDay,
        anchorMin,
        startClientX: clientX,
        isDragging: false,
      },
    };
  }

  return { kind: "NOOP" };
}

export function resolveIdleHoverFeedback(params: {
  readonly state: CalendarSessionState;
  readonly hit: CanvasHitTarget;
  readonly rawMin: number;
  readonly step: number;
}): {
  readonly hoveredId: string | null;
  readonly blade: { readonly instanceId: string; readonly cutMin: number } | null;
  readonly cursor: string;
} {
  const { state, hit, rawMin, step } = params;
  if (state.activeTool === "HAND") {
    return { hoveredId: null, blade: null, cursor: "grab" };
  }
  const isClip =
    hit.kind === "CLIP_BODY" || hit.kind === "CLIP_TRIM_START" || hit.kind === "CLIP_TRIM_END";
  if (state.activeTool === "BLADE") {
    if (isClip && !hit.clip.instance.isAllDay) {
      const cutMin = snapTimelineMinute(rawMin, state.snapEnabled, step, [], 0).minute;
      return {
        hoveredId: hit.clip.instance.instanceId,
        blade: { instanceId: hit.clip.instance.instanceId, cutMin },
        cursor: "crosshair",
      };
    }
    return { hoveredId: null, blade: null, cursor: hit.kind === "RULER" ? "grab" : "default" };
  }
  return {
    hoveredId: isClip ? hit.clip.instance.instanceId : null,
    blade: null,
    cursor: cursorForHoverHit(hit),
  };
}

export function resolveDoubleClickCreate(
  state: CalendarSessionState,
  hit: CanvasHitTarget,
): CalendarSessionAction | null {
  if (state.activeTool !== "SELECT") return null;
  const step = adaptiveSnapStepMin(state.viewportSpanMin);
  if (hit.kind === "EMPTY_TRACK") {
    const startMin = Math.floor(hit.minute / step) * step;
    return {
      type: "CREATE_EVENT",
      trackId: hit.track.id,
      title: "Nuovo evento",
      startMin,
      endMin: startMin + 60,
      isAllDay: false,
    };
  }
  if (hit.kind === "EMPTY_ALL_DAY") {
    const tr = state.tracks.find((t) => t.visible) ?? state.tracks[0];
    const dStart = Math.floor(hit.minute / MINUTES_PER_DAY) * MINUTES_PER_DAY;
    return {
      type: "CREATE_EVENT",
      trackId: tr?.id ?? "cal-work",
      title: "Evento giornaliero",
      startMin: dStart,
      endMin: dStart + MINUTES_PER_DAY,
      isAllDay: true,
    };
  }
  return null;
}
