export type AnchorClass =
  "REFERENCE_HEADER" | "HARD_LOCKED_ANCHOR" | "SOFT_LOCKED_ANCHOR" | "MAGNETIC_CLIP";

export type SplitPolicy = "AUTO_SPLIT" | "JUMP_OVER";

export interface RFC5545ItemMeta {
  readonly componentType: "VEVENT" | "VTODO";
  readonly isAllDay: boolean;
  readonly transp: "OPAQUE" | "TRANSPARENT";
  readonly hasExternalAttendees: boolean;
  readonly sourceReadonly: boolean;
}

export interface Anchor {
  readonly id: string;
  readonly class: AnchorClass;
  readonly startMin: number;
  readonly endMin: number;
  readonly preBufferMin: number;
  readonly postBufferMin: number;
  readonly isAllDay: boolean;
  readonly isTransparent: boolean;
}

export interface StorylineClip {
  readonly id: string;
  readonly targetDurationMin: number;
  readonly minViableSliceMin: number;
  readonly splitPolicy: SplitPolicy;
  readonly earliestStartMin?: number;
}

export interface ScheduledSlice {
  readonly clipId: string;
  readonly sliceIndex: number;
  readonly startMin: number;
  readonly endMin: number;
  readonly durationMin: number;
}

export interface OverflowItem {
  readonly clipId: string;
  readonly remainingDurationMin: number;
  readonly hadPartialSchedule: boolean;
}

export interface SolveInput {
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly anchors: readonly Anchor[];
  readonly clips: readonly StorylineClip[];
}

export interface SolveOutput {
  readonly referenceHeaderIds: readonly string[];
  readonly scheduledSlices: readonly ScheduledSlice[];
  readonly overflowPool: readonly OverflowItem[];
}

interface BlockedInterval {
  startMin: number;
  endMin: number;
}

export function classifyRFC5545Item(meta: RFC5545ItemMeta): AnchorClass {
  if (meta.isAllDay || meta.transp === "TRANSPARENT") {
    return "REFERENCE_HEADER";
  }
  if (meta.componentType === "VTODO") {
    return "MAGNETIC_CLIP";
  }
  if (meta.hasExternalAttendees || meta.sourceReadonly) {
    return "HARD_LOCKED_ANCHOR";
  }
  return "SOFT_LOCKED_ANCHOR";
}

export function validateAutomaticRipple(anchorClass: AnchorClass): void {
  if (anchorClass === "HARD_LOCKED_ANCHOR") {
    throw new Error("Automatic magnetic ripple is forbidden on HARD_LOCKED_ANCHOR items.");
  }
}

export function solveTimeline(input: SolveInput): SolveOutput {
  if (!Number.isInteger(input.dayInPointMin) || !Number.isInteger(input.dayOutPointMin)) {
    throw new Error("Day bounds must be integer epoch minutes.");
  }
  if (input.dayOutPointMin <= input.dayInPointMin) {
    throw new Error("dayOutPointMin must be strictly greater than dayInPointMin.");
  }

  const referenceHeaderIds: string[] = [];
  const rawObstacles: BlockedInterval[] = [];

  for (const anc of input.anchors) {
    if (anc.endMin < anc.startMin || anc.preBufferMin < 0 || anc.postBufferMin < 0) {
      throw new Error(`Invalid anchor bounds or J/L buffers on anchor "${anc.id}".`);
    }
    if (anc.isAllDay || anc.isTransparent || anc.class === "REFERENCE_HEADER") {
      referenceHeaderIds.push(anc.id);
      continue;
    }
    const effStart = anc.startMin - anc.preBufferMin;
    const effEnd = anc.endMin + anc.postBufferMin;
    if (effEnd > effStart) {
      rawObstacles.push({ startMin: effStart, endMin: effEnd });
    }
  }

  const obstacles = mergeBlockedIntervals(rawObstacles);

  for (const clip of input.clips) {
    if (
      clip.targetDurationMin <= 0 ||
      clip.minViableSliceMin < 1 ||
      (clip.earliestStartMin !== undefined && clip.earliestStartMin < 0)
    ) {
      throw new Error(`Invalid clip durations on clip "${clip.id}".`);
    }
  }

  let cursor = Math.max(input.dayInPointMin, input.playheadMin);
  const scheduledSlices: ScheduledSlice[] = [];
  const overflowPool: OverflowItem[] = [];

  for (const clip of input.clips) {
    if (clip.earliestStartMin !== undefined && clip.earliestStartMin > cursor) {
      cursor = clip.earliestStartMin;
    }
    let remaining = clip.targetDurationMin;
    let sliceIndex = 0;

    while (remaining > 0) {
      cursor = advancePastObstacles(cursor, obstacles);

      if (cursor >= input.dayOutPointMin) {
        overflowPool.push({
          clipId: clip.id,
          remainingDurationMin: remaining,
          hadPartialSchedule: sliceIndex > 0,
        });
        cursor = input.dayOutPointMin;
        break;
      }

      const nextObs = findNextObstacleBefore(cursor, input.dayOutPointMin, obstacles);
      const boundaryEnd = nextObs !== undefined ? nextObs.startMin : input.dayOutPointMin;
      const gap = boundaryEnd - cursor;

      if (gap >= remaining) {
        scheduledSlices.push({
          clipId: clip.id,
          sliceIndex,
          startMin: cursor,
          endMin: cursor + remaining,
          durationMin: remaining,
        });
        cursor += remaining;
        break;
      }

      const canSplit =
        clip.splitPolicy === "AUTO_SPLIT" &&
        gap >= clip.minViableSliceMin &&
        remaining - gap >= clip.minViableSliceMin;

      if (canSplit) {
        scheduledSlices.push({
          clipId: clip.id,
          sliceIndex,
          startMin: cursor,
          endMin: cursor + gap,
          durationMin: gap,
        });
        sliceIndex += 1;
        remaining -= gap;
        cursor = nextObs !== undefined ? nextObs.endMin : input.dayOutPointMin;
        continue;
      }

      cursor = nextObs !== undefined ? nextObs.endMin : input.dayOutPointMin;
    }
  }

  return {
    referenceHeaderIds,
    scheduledSlices,
    overflowPool,
  };
}

function mergeBlockedIntervals(intervals: readonly BlockedInterval[]): BlockedInterval[] {
  if (intervals.length === 0) {
    return [];
  }
  const sorted = intervals
    .map((item) => ({ startMin: item.startMin, endMin: item.endMin }))
    .sort((a, b) => (a.startMin !== b.startMin ? a.startMin - b.startMin : a.endMin - b.endMin));

  const first = sorted[0];
  if (first === undefined) {
    return [];
  }

  const merged: BlockedInterval[] = [];
  let curr: BlockedInterval = { startMin: first.startMin, endMin: first.endMin };

  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i];
    if (next === undefined) {
      continue;
    }
    if (next.startMin <= curr.endMin) {
      if (next.endMin > curr.endMin) {
        curr.endMin = next.endMin;
      }
    } else {
      merged.push(curr);
      curr = { startMin: next.startMin, endMin: next.endMin };
    }
  }
  merged.push(curr);
  return merged;
}

function advancePastObstacles(cursor: number, obstacles: readonly BlockedInterval[]): number {
  let pos = cursor;
  for (const obs of obstacles) {
    if (obs.endMin <= pos) {
      continue;
    }
    if (obs.startMin <= pos && pos < obs.endMin) {
      pos = obs.endMin;
      continue;
    }
    if (obs.startMin > pos) {
      break;
    }
  }
  return pos;
}

function findNextObstacleBefore(
  cursor: number,
  limit: number,
  obstacles: readonly BlockedInterval[],
): BlockedInterval | undefined {
  for (const obs of obstacles) {
    if (obs.startMin > cursor) {
      return obs.startMin < limit ? obs : undefined;
    }
  }
  return undefined;
}
