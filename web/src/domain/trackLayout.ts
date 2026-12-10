import type { CalendarTrack, ExpandedCalendarInstance } from "./calendarModel";

export interface SpanInput {
  readonly id: string;
  readonly trackId: string;
  readonly startMin: number;
  readonly endMin: number;
  readonly isAllDay: boolean;
}

export interface SubLanePlacement {
  readonly id: string;
  readonly subLane: number;
}

export interface PackResult {
  readonly laneCount: number;
  readonly placements: readonly SubLanePlacement[];
}

export const RULER_HEIGHT_PX = 48;
export const ALL_DAY_SUBLANE_HEIGHT_PX = 26;
export const ALL_DAY_TRACK_PADDING_PX = 10;
export const TIMED_SUBLANE_HEIGHT_PX = 54;
export const TIMED_TRACK_PADDING_PX = 16;
export const MIN_TIMED_TRACK_HEIGHT_PX = 76;

export interface PositionedClip {
  readonly instance: ExpandedCalendarInstance;
  readonly trackColor: string;
  readonly subLane: number;
  readonly topY: number;
  readonly heightPx: number;
}

export interface TrackRowGeometry {
  readonly track: CalendarTrack;
  readonly topY: number;
  readonly heightPx: number;
  readonly laneCount: number;
  readonly clips: readonly PositionedClip[];
}

export interface MultiTrackLayoutGeometry {
  readonly rulerHeightPx: number;
  readonly allDayTopY: number;
  readonly allDayHeightPx: number;
  readonly allDayLaneCount: number;
  readonly allDayClips: readonly PositionedClip[];
  readonly trackRows: readonly TrackRowGeometry[];
  readonly totalContentHeightPx: number;
}

/**
 * Deterministic O(N log N) interval graph coloring / sub-lane packer.
 * Identical across Go (backend/internal/domain/tracklayout) and TypeScript.
 */
export function packSubLanes(events: readonly SpanInput[]): PackResult {
  if (events.length === 0) {
    return {
      laneCount: 1,
      placements: [],
    };
  }

  const sorted = [...events].sort((a, b) => {
    if (a.startMin !== b.startMin) {
      return a.startMin - b.startMin;
    }
    const durA = Math.max(1, a.endMin - a.startMin);
    const durB = Math.max(1, b.endMin - b.startMin);
    if (durA !== durB) {
      return durB - durA;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const laneEnds: number[] = [];
  const placements: SubLanePlacement[] = [];

  for (const ev of sorted) {
    const effEnd = ev.startMin + Math.max(1, ev.endMin - ev.startMin);
    let assigned = -1;
    for (let idx = 0; idx < laneEnds.length; idx += 1) {
      const laneEnd = laneEnds[idx];
      if (laneEnd !== undefined && laneEnd <= ev.startMin) {
        assigned = idx;
        laneEnds[idx] = effEnd;
        break;
      }
    }
    if (assigned === -1) {
      assigned = laneEnds.length;
      laneEnds.push(effEnd);
    }
    placements.push({ id: ev.id, subLane: assigned });
  }

  return {
    laneCount: Math.max(1, laneEnds.length),
    placements,
  };
}

/**
 * Computes exact vertical track row coordinates and sub-lane clip boxes so Left Track Headers
 * and HTML5 Canvas 2D horizontal tracks align pixel-for-pixel.
 */
export function computeMultiTrackGeometry(
  tracks: readonly CalendarTrack[],
  instances: readonly ExpandedCalendarInstance[],
): MultiTrackLayoutGeometry {
  const trackColorMap = new Map<string, string>();
  for (const t of tracks) {
    trackColorMap.set(t.id, t.color);
  }

  const visibleTracks = [...tracks]
    .filter((t) => t.visible)
    .sort((a, b) =>
      a.sortOrder !== b.sortOrder ? a.sortOrder - b.sortOrder : a.id.localeCompare(b.id),
    );

  // 1. All-Day horizontal banner track directly below the 2-tier Timecode Ruler
  const allDayInstances = instances.filter((inst) => inst.isAllDay);
  const allDayPacked = packSubLanes(
    allDayInstances.map((inst) => ({
      id: inst.instanceId,
      trackId: inst.trackId,
      startMin: inst.startMin,
      endMin: inst.endMin,
      isAllDay: true,
    })),
  );
  const allDaySubMap = new Map<string, number>();
  for (const p of allDayPacked.placements) {
    allDaySubMap.set(p.id, p.subLane);
  }

  const allDayTopY = RULER_HEIGHT_PX;
  const allDayHeightPx =
    allDayPacked.laneCount * ALL_DAY_SUBLANE_HEIGHT_PX + ALL_DAY_TRACK_PADDING_PX;

  const allDayClips: PositionedClip[] = allDayInstances.map((inst) => {
    const subLane = allDaySubMap.get(inst.instanceId) ?? 0;
    return {
      instance: inst,
      trackColor: trackColorMap.get(inst.trackId) ?? "#3b82f6",
      subLane,
      topY: allDayTopY + 5 + subLane * ALL_DAY_SUBLANE_HEIGHT_PX,
      heightPx: ALL_DAY_SUBLANE_HEIGHT_PX - 4,
    };
  });

  // 2. Timed Multi-Track Calendar Lanes
  let cursorY = allDayTopY + allDayHeightPx;
  const trackRows: TrackRowGeometry[] = [];

  for (const track of visibleTracks) {
    const trackInstances = instances.filter((inst) => !inst.isAllDay && inst.trackId === track.id);
    const packed = packSubLanes(
      trackInstances.map((inst) => ({
        id: inst.instanceId,
        trackId: inst.trackId,
        startMin: inst.startMin,
        endMin: inst.endMin,
        isAllDay: false,
      })),
    );
    const subMap = new Map<string, number>();
    for (const p of packed.placements) {
      subMap.set(p.id, p.subLane);
    }

    const rowHeightPx = Math.max(
      MIN_TIMED_TRACK_HEIGHT_PX,
      packed.laneCount * TIMED_SUBLANE_HEIGHT_PX + TIMED_TRACK_PADDING_PX,
    );
    const verticalOffset =
      packed.laneCount === 1 ? Math.round((rowHeightPx - (TIMED_SUBLANE_HEIGHT_PX - 4)) / 2) : 8;

    const clips: PositionedClip[] = trackInstances.map((inst) => {
      const subLane = subMap.get(inst.instanceId) ?? 0;
      return {
        instance: inst,
        trackColor: track.color,
        subLane,
        topY: cursorY + verticalOffset + subLane * TIMED_SUBLANE_HEIGHT_PX,
        heightPx: TIMED_SUBLANE_HEIGHT_PX - 4,
      };
    });

    trackRows.push({
      track,
      topY: cursorY,
      heightPx: rowHeightPx,
      laneCount: packed.laneCount,
      clips,
    });
    cursorY += rowHeightPx;
  }

  return {
    rulerHeightPx: RULER_HEIGHT_PX,
    allDayTopY,
    allDayHeightPx,
    allDayLaneCount: allDayPacked.laneCount,
    allDayClips,
    trackRows,
    totalContentHeightPx: cursorY,
  };
}

export interface SnapResult {
  readonly minute: number;
  readonly snappedEdgeMin: number | null;
}

/**
 * FCPX Magnetic Edge Snapping (Select tool with Snap [N] active):
 * Snaps first to nearby event start/end edges or Now playhead within edgeThresholdMin,
 * falling back to gridStepMin (e.g. 15m) without rippling or displacing any other event.
 */
export function snapTimelineMinute(
  rawMin: number,
  snapEnabled: boolean,
  gridStepMin: number,
  candidateEdgesMin: readonly number[],
  edgeThresholdMin: number,
): SnapResult {
  if (!snapEnabled) {
    return { minute: Math.round(rawMin), snappedEdgeMin: null };
  }

  let bestEdge: number | null = null;
  let bestDist = edgeThresholdMin + 0.0001;
  for (const edge of candidateEdgesMin) {
    const dist = Math.abs(rawMin - edge);
    if (dist <= bestDist) {
      bestDist = dist;
      bestEdge = edge;
    }
  }
  if (bestEdge !== null) {
    return { minute: Math.round(bestEdge), snappedEdgeMin: Math.round(bestEdge) };
  }

  const safeStep = Math.max(1, Math.round(gridStepMin));
  return {
    minute: Math.round(rawMin / safeStep) * safeStep,
    snappedEdgeMin: null,
  };
}
