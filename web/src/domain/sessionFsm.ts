import { type DurationObservation } from "./durationMirror";
import { DEFAULT_IMPORTED_FIRST_FRAME, parseICSFeed } from "./icsParser";
import {
  type Anchor,
  type OverflowItem,
  type ScheduledSlice,
  type SolveOutput,
  type SplitPolicy,
  type StorylineClip,
  solveTimeline,
} from "./solver";
import {
  buildNightOffHoursAnchors,
  DEFAULT_DAILY_IN_MIN,
  DEFAULT_DAILY_OUT_MIN,
  formatWeekMinuteLabel,
  MINUTES_PER_DAY,
} from "./weekProjection";

export const MAX_HISTORY_SNAPSHOTS = 50;
const DEFAULT_DAY_DATE = "2026-03-16";
const MIN_VIEWPORT_SPAN_MIN = 120; // 2h micro-zoom

export type SessionMode = "PLANNING" | "EXECUTING";
export type ViewLayout = "DESKTOP_HORIZONTAL" | "MOBILE_VERTICAL";
export type MobileZoomPreset = "FOCUS_2H" | "WORKDAY_8H" | "FULL_DAY" | "CONTINUOUS_WEEK";

export interface SessionAnchor extends Anchor {
  readonly title?: string;
  readonly description?: string;
}

export interface StorylineTask extends StorylineClip {
  readonly title: string;
  readonly firstFrame: string;
}

export interface MediaPoolItem {
  readonly id: string;
  readonly parentTaskId: string;
  readonly title: string;
  readonly firstFrame: string;
  readonly durationMin: number;
}

export interface UndoableSnapshot {
  readonly mode: SessionMode;
  readonly dayDate: string;
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly anchors: readonly SessionAnchor[];
  readonly storyline: readonly StorylineTask[];
  readonly mediaPool: readonly MediaPoolItem[];
  readonly layout: SolveOutput;
  readonly durationObservations: readonly DurationObservation[];
}

export interface TimelineSessionState {
  readonly mode: SessionMode;
  readonly dayDate: string;
  readonly horizonDays: number;
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly viewportStartMin: number;
  readonly viewportSpanMin: number;
  readonly compressNightHours: boolean;
  readonly anchors: readonly SessionAnchor[];
  readonly storyline: readonly StorylineTask[];
  readonly mediaPool: readonly MediaPoolItem[];
  readonly layout: SolveOutput;
  readonly viewLayout: ViewLayout;
  readonly mobileZoom: MobileZoomPreset;
  readonly ghostPreviewClipId: string | null;
  readonly ghostSlices: readonly ScheduledSlice[];
  readonly ghostOverflowItem: OverflowItem | null;
  readonly durationObservations: readonly DurationObservation[];
  readonly lastImportWarnings: readonly string[];
  readonly undoStack: readonly UndoableSnapshot[];
  readonly redoStack: readonly UndoableSnapshot[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export type SessionAction =
  | { readonly type: "ENTER_PLAY_MODE" }
  | { readonly type: "EXIT_PLAY_MODE" }
  | { readonly type: "UNDO" }
  | { readonly type: "REDO" }
  | { readonly type: "SCRUB_PLAYHEAD"; readonly playheadMin: number }
  | { readonly type: "PUSH_RIPPLE_15M" }
  | { readonly type: "COMPLETE_ACTIVE_EARLY"; readonly completedAtMin: number }
  | { readonly type: "MICRO_SLICE_5M" }
  | {
      readonly type: "ADJUST_ANCHOR_BUFFER";
      readonly anchorId: string;
      readonly preBufferMin: number;
      readonly postBufferMin: number;
    }
  | {
      readonly type: "ADD_MEDIA_POOL_ITEM";
      readonly id?: string;
      readonly title: string;
      readonly firstFrame: string;
      readonly durationMin: number;
    }
  | {
      readonly type: "SCHEDULE_POOL_ITEM";
      readonly poolItemId: string;
      readonly splitPolicy?: SplitPolicy;
      readonly minViableSliceMin?: number;
      readonly earliestStartMin?: number;
    }
  | {
      readonly type: "RETURN_CLIP_TO_POOL";
      readonly clipId: string;
    }
  | {
      readonly type: "TOGGLE_CLIP_SPLIT_POLICY";
      readonly clipId: string;
    }
  | {
      readonly type: "SET_GHOST_PREVIEW_CLIP";
      readonly clipId: string | null;
    }
  | {
      readonly type: "IMPORT_ICS_TEXT";
      readonly rawIcs: string;
      readonly targetDate?: string;
    }
  | {
      readonly type: "SET_VIEW_LAYOUT";
      readonly viewLayout: ViewLayout;
    }
  | {
      readonly type: "SET_MOBILE_ZOOM";
      readonly mobileZoom: MobileZoomPreset;
    }
  | {
      readonly type: "SET_VIEWPORT_WINDOW";
      readonly viewportStartMin: number;
      readonly viewportSpanMin: number;
    }
  | {
      readonly type: "PAN_VIEWPORT";
      readonly deltaMin: number;
    }
  | {
      readonly type: "FOCUS_WEEK_DAY";
      readonly dayOffset: number;
      readonly zoomSpanMin?: number;
    }
  | {
      readonly type: "TOGGLE_COMPRESS_NIGHTS";
    };

export function createTimelineSession(params: {
  readonly dayDate?: string;
  readonly horizonDays?: number;
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly viewportStartMin?: number;
  readonly viewportSpanMin?: number;
  readonly compressNightHours?: boolean;
  readonly anchors: readonly SessionAnchor[];
  readonly storyline: readonly StorylineTask[];
  readonly mediaPool?: readonly MediaPoolItem[];
  readonly viewLayout?: ViewLayout;
  readonly mobileZoom?: MobileZoomPreset;
  readonly durationObservations?: readonly DurationObservation[];
}): TimelineSessionState {
  const inferredHorizonDays =
    params.horizonDays ??
    (params.dayOutPointMin > MINUTES_PER_DAY
      ? Math.floor((params.dayOutPointMin - 1) / MINUTES_PER_DAY) + 1
      : 1);
  const horizonDays = Math.max(1, Math.min(14, Math.trunc(inferredHorizonDays)));
  const totalCalendarSpanMin =
    horizonDays > 1
      ? horizonDays * MINUTES_PER_DAY
      : Math.max(1, params.dayOutPointMin - params.dayInPointMin);
  const defaultViewportStart = horizonDays > 1 ? 0 : params.dayInPointMin;
  const rawSpan = params.viewportSpanMin ?? totalCalendarSpanMin;
  const clampedViewport = clampViewportWindow(
    params.viewportStartMin ?? defaultViewportStart,
    rawSpan,
    horizonDays,
    params.dayInPointMin,
    params.dayOutPointMin,
  );

  const nightAnchors = buildNightOffHoursAnchors(
    horizonDays,
    DEFAULT_DAILY_IN_MIN,
    DEFAULT_DAILY_OUT_MIN,
  );
  const layout = solveTimeline({
    dayInPointMin: params.dayInPointMin,
    dayOutPointMin: params.dayOutPointMin,
    playheadMin: params.playheadMin,
    anchors: nightAnchors.length > 0 ? [...params.anchors, ...nightAnchors] : params.anchors,
    clips: params.storyline,
  });

  return {
    mode: "PLANNING",
    dayDate: params.dayDate ?? DEFAULT_DAY_DATE,
    horizonDays,
    dayInPointMin: params.dayInPointMin,
    dayOutPointMin: params.dayOutPointMin,
    playheadMin: params.playheadMin,
    viewportStartMin: clampedViewport.viewportStartMin,
    viewportSpanMin: clampedViewport.viewportSpanMin,
    compressNightHours: params.compressNightHours ?? horizonDays > 1,
    anchors: params.anchors,
    storyline: params.storyline,
    mediaPool: params.mediaPool ?? [],
    layout,
    viewLayout: params.viewLayout ?? "DESKTOP_HORIZONTAL",
    mobileZoom: params.mobileZoom ?? "WORKDAY_8H",
    ghostPreviewClipId: null,
    ghostSlices: [],
    ghostOverflowItem: null,
    durationObservations: params.durationObservations ?? [],
    lastImportWarnings: [],
    undoStack: [],
    redoStack: [],
    canUndo: false,
    canRedo: false,
  };
}

export function applySessionAction(
  state: TimelineSessionState,
  action: SessionAction,
): TimelineSessionState {
  switch (action.type) {
    case "ENTER_PLAY_MODE": {
      if (state.layout.scheduledSlices.length === 0 || state.mode === "EXECUTING") {
        return state;
      }
      return {
        ...state,
        mode: "EXECUTING",
        ghostPreviewClipId: null,
        ghostSlices: [],
        ghostOverflowItem: null,
      };
    }
    case "EXIT_PLAY_MODE": {
      if (state.mode === "PLANNING") {
        return state;
      }
      return { ...state, mode: "PLANNING" };
    }
    case "UNDO": {
      if (state.undoStack.length === 0) {
        return state;
      }
      const snapshot = state.undoStack[state.undoStack.length - 1];
      if (snapshot === undefined) {
        return state;
      }
      const nextUndoStack = state.undoStack.slice(0, -1);
      const nextRedoStack = [...state.redoStack, captureSnapshot(state)].slice(
        -MAX_HISTORY_SNAPSHOTS,
      );
      const safeMode: SessionMode =
        snapshot.layout.scheduledSlices.length === 0 ? "PLANNING" : snapshot.mode;

      return {
        ...state,
        mode: safeMode,
        dayDate: snapshot.dayDate,
        dayInPointMin: snapshot.dayInPointMin,
        dayOutPointMin: snapshot.dayOutPointMin,
        playheadMin: snapshot.playheadMin,
        anchors: snapshot.anchors,
        storyline: snapshot.storyline,
        mediaPool: snapshot.mediaPool,
        layout: snapshot.layout,
        durationObservations: snapshot.durationObservations,
        ghostPreviewClipId: null,
        ghostSlices: [],
        ghostOverflowItem: null,
        undoStack: nextUndoStack,
        redoStack: nextRedoStack,
        canUndo: nextUndoStack.length > 0,
        canRedo: nextRedoStack.length > 0,
      };
    }
    case "REDO": {
      if (state.redoStack.length === 0) {
        return state;
      }
      const snapshot = state.redoStack[state.redoStack.length - 1];
      if (snapshot === undefined) {
        return state;
      }
      const nextRedoStack = state.redoStack.slice(0, -1);
      const nextUndoStack = [...state.undoStack, captureSnapshot(state)].slice(
        -MAX_HISTORY_SNAPSHOTS,
      );
      const safeMode: SessionMode =
        snapshot.layout.scheduledSlices.length === 0 ? "PLANNING" : snapshot.mode;

      return {
        ...state,
        mode: safeMode,
        dayDate: snapshot.dayDate,
        dayInPointMin: snapshot.dayInPointMin,
        dayOutPointMin: snapshot.dayOutPointMin,
        playheadMin: snapshot.playheadMin,
        anchors: snapshot.anchors,
        storyline: snapshot.storyline,
        mediaPool: snapshot.mediaPool,
        layout: snapshot.layout,
        durationObservations: snapshot.durationObservations,
        ghostPreviewClipId: null,
        ghostSlices: [],
        ghostOverflowItem: null,
        undoStack: nextUndoStack,
        redoStack: nextRedoStack,
        canUndo: nextUndoStack.length > 0,
        canRedo: nextRedoStack.length > 0,
      };
    }
    case "SCRUB_PLAYHEAD": {
      const clamped = Math.max(
        state.dayInPointMin,
        Math.min(state.dayOutPointMin, Math.trunc(action.playheadMin)),
      );
      if (clamped === state.playheadMin) {
        return state;
      }
      return commitMutation(state, recomputeLayout({ ...state, playheadMin: clamped }));
    }
    case "PUSH_RIPPLE_15M": {
      const activeId = state.layout.scheduledSlices[0]?.clipId;
      if (activeId === undefined) {
        return state;
      }
      const updatedStoryline = state.storyline.map((task) =>
        task.id === activeId ? { ...task, targetDurationMin: task.targetDurationMin + 15 } : task,
      );
      return commitMutation(state, recomputeLayout({ ...state, storyline: updatedStoryline }));
    }
    case "COMPLETE_ACTIVE_EARLY": {
      const activeSlice = state.layout.scheduledSlices[0];
      if (activeSlice === undefined) {
        return state;
      }
      const activeId = activeSlice.clipId;
      const activeTask = state.storyline.find((task) => task.id === activeId);

      const nextPlayhead = Math.max(
        state.dayInPointMin,
        Math.min(state.dayOutPointMin, Math.trunc(action.completedAtMin)),
      );

      let nextObservations = state.durationObservations;
      if (activeTask !== undefined) {
        let priorSlicesMin = 0;
        for (const sl of state.layout.scheduledSlices) {
          if (sl.clipId === activeId && sl.sliceIndex < activeSlice.sliceIndex) {
            priorSlicesMin += sl.durationMin;
          }
        }
        const currentSliceElapsed = Math.max(1, nextPlayhead - activeSlice.startMin);
        const observation: DurationObservation = {
          taskId: activeTask.id,
          title: activeTask.title,
          plannedDurationMin: activeTask.targetDurationMin,
          actualDurationMin: priorSlicesMin + currentSliceElapsed,
        };
        nextObservations = [...state.durationObservations, observation];
      }

      const remainingStoryline = state.storyline.filter((task) => task.id !== activeId);
      let nextState = recomputeLayout({
        ...state,
        playheadMin: nextPlayhead,
        storyline: remainingStoryline,
        durationObservations: nextObservations,
      });
      if (nextState.layout.scheduledSlices.length === 0) {
        nextState = { ...nextState, mode: "PLANNING" };
      }
      return commitMutation(state, nextState);
    }
    case "MICRO_SLICE_5M": {
      const activeId = state.layout.scheduledSlices[0]?.clipId ?? state.storyline[0]?.id;
      if (activeId === undefined) {
        return state;
      }
      const targetTask = state.storyline.find((task) => task.id === activeId);
      if (targetTask === undefined || targetTask.targetDurationMin <= 5) {
        return state;
      }

      const remainderMin = targetTask.targetDurationMin - 5;
      const microId = allocateUniqueId(
        `${targetTask.id}-micro5m`,
        state.storyline,
        state.mediaPool,
      );
      const microTask: StorylineTask = {
        id: microId,
        title: `${targetTask.title} (Micro-Taglio Avvio 5m)`,
        firstFrame: targetTask.firstFrame,
        targetDurationMin: 5,
        minViableSliceMin: 5,
        splitPolicy: "JUMP_OVER" satisfies SplitPolicy,
      };
      const nextStoryline = state.storyline.map((task) =>
        task.id === activeId ? microTask : task,
      );
      const poolId = allocateUniqueId(`${targetTask.id}-pool`, state.storyline, state.mediaPool);
      const deferredItem: MediaPoolItem = {
        id: poolId,
        parentTaskId: targetTask.id,
        title: targetTask.title,
        firstFrame: targetTask.firstFrame,
        durationMin: remainderMin,
      };

      return commitMutation(
        state,
        recomputeLayout({
          ...state,
          storyline: nextStoryline,
          mediaPool: [...state.mediaPool, deferredItem],
        }),
      );
    }
    case "ADJUST_ANCHOR_BUFFER": {
      const pre = Math.max(0, Math.min(240, Math.trunc(action.preBufferMin)));
      const post = Math.max(0, Math.min(240, Math.trunc(action.postBufferMin)));
      let changed = false;
      const nextAnchors = state.anchors.map((anc) => {
        if (anc.id !== action.anchorId) {
          return anc;
        }
        if (anc.preBufferMin === pre && anc.postBufferMin === post) {
          return anc;
        }
        changed = true;
        return { ...anc, preBufferMin: pre, postBufferMin: post };
      });
      if (!changed) {
        return state;
      }
      return commitMutation(state, recomputeLayout({ ...state, anchors: nextAnchors }));
    }
    case "ADD_MEDIA_POOL_ITEM": {
      const trimmedTitle = action.title.trim();
      if (trimmedTitle.length === 0) {
        return state;
      }
      const trimmedFirstFrame = action.firstFrame.trim();
      const firstFrame =
        trimmedFirstFrame.length > 0 ? trimmedFirstFrame : DEFAULT_IMPORTED_FIRST_FRAME;
      const durationMin = Math.max(5, Math.min(720, Math.trunc(action.durationMin)));

      const baseSlug =
        action.id !== undefined && action.id.trim().length > 0
          ? action.id.trim()
          : `pool-${slugifyIdentifier(trimmedTitle)}`;
      const uniqueId = allocateUniqueId(baseSlug, state.storyline, state.mediaPool);

      const newItem: MediaPoolItem = {
        id: uniqueId,
        parentTaskId: uniqueId,
        title: trimmedTitle,
        firstFrame,
        durationMin,
      };

      return commitMutation(state, {
        ...state,
        mediaPool: [...state.mediaPool, newItem],
      });
    }
    case "SCHEDULE_POOL_ITEM": {
      const poolItem = state.mediaPool.find((item) => item.id === action.poolItemId);
      if (poolItem === undefined) {
        return state;
      }
      const remainingPool = state.mediaPool.filter((item) => item.id !== action.poolItemId);
      const targetDurationMin = Math.max(1, Math.trunc(poolItem.durationMin));
      const requestedMinSlice = action.minViableSliceMin ?? 15;
      const minViableSliceMin = Math.max(
        1,
        Math.min(targetDurationMin, Math.trunc(requestedMinSlice)),
      );
      const splitPolicy: SplitPolicy = action.splitPolicy ?? "AUTO_SPLIT";
      const clipId = allocateUniqueId(poolItem.id, state.storyline, remainingPool);

      const promotedTask: StorylineTask =
        action.earliestStartMin !== undefined && action.earliestStartMin > 0
          ? {
              id: clipId,
              title: poolItem.title,
              firstFrame: poolItem.firstFrame,
              targetDurationMin,
              minViableSliceMin,
              splitPolicy,
              earliestStartMin: Math.trunc(action.earliestStartMin),
            }
          : {
              id: clipId,
              title: poolItem.title,
              firstFrame: poolItem.firstFrame,
              targetDurationMin,
              minViableSliceMin,
              splitPolicy,
            };

      return commitMutation(
        state,
        recomputeLayout({
          ...state,
          storyline: [...state.storyline, promotedTask],
          mediaPool: remainingPool,
        }),
      );
    }
    case "RETURN_CLIP_TO_POOL": {
      const targetClip = state.storyline.find((clip) => clip.id === action.clipId);
      if (targetClip === undefined) {
        return state;
      }
      const remainingStoryline = state.storyline.filter((clip) => clip.id !== action.clipId);
      const poolId = allocateUniqueId(targetClip.id, remainingStoryline, state.mediaPool);
      const returnedPoolItem: MediaPoolItem = {
        id: poolId,
        parentTaskId: targetClip.id,
        title: targetClip.title,
        firstFrame: targetClip.firstFrame,
        durationMin: targetClip.targetDurationMin,
      };

      let nextState = recomputeLayout({
        ...state,
        storyline: remainingStoryline,
        mediaPool: [...state.mediaPool, returnedPoolItem],
      });
      if (nextState.layout.scheduledSlices.length === 0 && nextState.mode === "EXECUTING") {
        nextState = { ...nextState, mode: "PLANNING" };
      }
      return commitMutation(state, nextState);
    }
    case "TOGGLE_CLIP_SPLIT_POLICY": {
      let found = false;
      const nextStoryline = state.storyline.map((clip) => {
        if (clip.id !== action.clipId) {
          return clip;
        }
        found = true;
        const nextPolicy: SplitPolicy =
          clip.splitPolicy === "AUTO_SPLIT" ? "JUMP_OVER" : "AUTO_SPLIT";
        return { ...clip, splitPolicy: nextPolicy };
      });
      if (!found) {
        return state;
      }
      return commitMutation(state, recomputeLayout({ ...state, storyline: nextStoryline }));
    }
    case "SET_GHOST_PREVIEW_CLIP": {
      if (action.clipId === null) {
        if (state.ghostPreviewClipId === null && state.ghostSlices.length === 0) {
          return state;
        }
        return {
          ...state,
          ghostPreviewClipId: null,
          ghostSlices: [],
          ghostOverflowItem: null,
        };
      }

      const ghost = computeInlineGhostPreview(state, action.clipId);
      if (ghost === undefined) {
        return {
          ...state,
          ghostPreviewClipId: null,
          ghostSlices: [],
          ghostOverflowItem: null,
        };
      }

      return {
        ...state,
        ghostPreviewClipId: action.clipId,
        ghostSlices: ghost.ghostSlices,
        ghostOverflowItem: ghost.ghostOverflowItem,
      };
    }
    case "IMPORT_ICS_TEXT": {
      const targetForParse =
        action.targetDate ?? (state.horizonDays > 1 ? state.dayDate : undefined);
      const parsed = parseICSFeed(action.rawIcs, targetForParse, state.horizonDays);
      const importedIds = new Set(parsed.anchors.map((a) => a.id));
      const mergedAnchors: SessionAnchor[] = [
        ...state.anchors.filter((existing) => !importedIds.has(existing.id)),
        ...parsed.anchors,
      ].sort((a, b) => (a.startMin !== b.startMin ? a.startMin - b.startMin : a.endMin - b.endMin));

      const existingPoolIds = new Set(state.mediaPool.map((item) => item.id));
      const existingParentIds = new Set(state.mediaPool.map((item) => item.parentTaskId));
      const existingStoryIds = new Set(state.storyline.map((clip) => clip.id));

      const addedPoolItems: MediaPoolItem[] = [];
      for (const item of parsed.mediaPoolItems) {
        if (
          existingPoolIds.has(item.id) ||
          existingParentIds.has(item.parentTaskId) ||
          existingStoryIds.has(item.id) ||
          existingStoryIds.has(item.parentTaskId)
        ) {
          continue;
        }
        addedPoolItems.push(item);
      }

      const hasChanges = parsed.anchors.length > 0 || addedPoolItems.length > 0;
      if (!hasChanges) {
        return {
          ...state,
          lastImportWarnings: parsed.warnings,
        };
      }

      const nextState = recomputeLayout({
        ...state,
        dayDate: parsed.targetDate,
        anchors: mergedAnchors,
        mediaPool: [...state.mediaPool, ...addedPoolItems],
        lastImportWarnings: parsed.warnings,
      });
      return commitMutation(state, nextState);
    }
    case "SET_VIEW_LAYOUT": {
      if (state.viewLayout === action.viewLayout) {
        return state;
      }
      return {
        ...state,
        viewLayout: action.viewLayout,
      };
    }
    case "SET_MOBILE_ZOOM": {
      if (state.mobileZoom === action.mobileZoom) {
        return state;
      }
      return {
        ...state,
        mobileZoom: action.mobileZoom,
      };
    }
    case "SET_VIEWPORT_WINDOW": {
      const clamped = clampViewportWindow(
        action.viewportStartMin,
        action.viewportSpanMin,
        state.horizonDays,
        state.dayInPointMin,
        state.dayOutPointMin,
      );
      if (
        clamped.viewportStartMin === state.viewportStartMin &&
        clamped.viewportSpanMin === state.viewportSpanMin
      ) {
        return state;
      }
      return {
        ...state,
        viewportStartMin: clamped.viewportStartMin,
        viewportSpanMin: clamped.viewportSpanMin,
      };
    }
    case "PAN_VIEWPORT": {
      const clamped = clampViewportWindow(
        state.viewportStartMin + Math.trunc(action.deltaMin),
        state.viewportSpanMin,
        state.horizonDays,
        state.dayInPointMin,
        state.dayOutPointMin,
      );
      if (clamped.viewportStartMin === state.viewportStartMin) {
        return state;
      }
      return {
        ...state,
        viewportStartMin: clamped.viewportStartMin,
      };
    }
    case "FOCUS_WEEK_DAY": {
      const safeDay = Math.max(0, Math.min(state.horizonDays - 1, Math.trunc(action.dayOffset)));
      const targetSpan = action.zoomSpanMin ?? state.viewportSpanMin;
      const dayCenter = safeDay * MINUTES_PER_DAY + Math.floor(MINUTES_PER_DAY / 2);
      const desiredStart =
        targetSpan <= MINUTES_PER_DAY
          ? safeDay * MINUTES_PER_DAY
          : dayCenter - Math.floor(targetSpan / 2);
      const clamped = clampViewportWindow(
        desiredStart,
        targetSpan,
        state.horizonDays,
        state.dayInPointMin,
        state.dayOutPointMin,
      );
      return {
        ...state,
        viewportStartMin: clamped.viewportStartMin,
        viewportSpanMin: clamped.viewportSpanMin,
      };
    }
    case "TOGGLE_COMPRESS_NIGHTS": {
      return {
        ...state,
        compressNightHours: !state.compressNightHours,
      };
    }
  }
}

export function resolveVisibleTimeWindow(params: {
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly viewLayout: ViewLayout;
  readonly mobileZoom: MobileZoomPreset;
  readonly horizonDays?: number;
  readonly viewportStartMin?: number;
  readonly viewportSpanMin?: number;
}): { readonly windowStartMin: number; readonly windowEndMin: number } {
  const horizonDays = params.horizonDays ?? 1;
  const minBound = horizonDays > 1 ? 0 : params.dayInPointMin;
  const maxBound = horizonDays > 1 ? horizonDays * MINUTES_PER_DAY : params.dayOutPointMin;
  const totalSpan = Math.max(1, maxBound - minBound);

  if (params.viewLayout === "DESKTOP_HORIZONTAL") {
    if (params.viewportStartMin !== undefined && params.viewportSpanMin !== undefined) {
      const clamped = clampViewportWindow(
        params.viewportStartMin,
        params.viewportSpanMin,
        horizonDays,
        params.dayInPointMin,
        params.dayOutPointMin,
      );
      return {
        windowStartMin: clamped.viewportStartMin,
        windowEndMin: clamped.viewportStartMin + clamped.viewportSpanMin,
      };
    }
    return {
      windowStartMin: minBound,
      windowEndMin: maxBound,
    };
  }

  if (params.mobileZoom === "CONTINUOUS_WEEK") {
    return {
      windowStartMin: minBound,
      windowEndMin: maxBound,
    };
  }
  if (params.mobileZoom === "FULL_DAY") {
    if (horizonDays <= 1) {
      return {
        windowStartMin: params.dayInPointMin,
        windowEndMin: params.dayOutPointMin,
      };
    }
    const currentDay = Math.min(
      horizonDays - 1,
      Math.max(0, Math.floor(params.playheadMin / MINUTES_PER_DAY)),
    );
    return {
      windowStartMin: currentDay * MINUTES_PER_DAY,
      windowEndMin: (currentDay + 1) * MINUTES_PER_DAY,
    };
  }

  const targetSpan =
    params.mobileZoom === "FOCUS_2H" ? Math.min(120, totalSpan) : Math.min(480, totalSpan);

  const half = Math.floor(targetSpan / 2);
  let start = Math.trunc(params.playheadMin) - half;
  if (start < minBound) {
    start = minBound;
  }
  let end = start + targetSpan;
  if (end > maxBound) {
    end = maxBound;
    start = Math.max(minBound, end - targetSpan);
  }

  return {
    windowStartMin: start,
    windowEndMin: end,
  };
}

function clampViewportWindow(
  rawStartMin: number,
  rawSpanMin: number,
  horizonDays: number,
  dayInPointMin: number,
  dayOutPointMin: number,
): { readonly viewportStartMin: number; readonly viewportSpanMin: number } {
  const minBound = horizonDays > 1 ? 0 : dayInPointMin;
  const maxBound = horizonDays > 1 ? horizonDays * MINUTES_PER_DAY : dayOutPointMin;
  const maxSpan = Math.max(MIN_VIEWPORT_SPAN_MIN, maxBound - minBound);
  const span = Math.max(MIN_VIEWPORT_SPAN_MIN, Math.min(maxSpan, Math.trunc(rawSpanMin)));
  const start = Math.max(minBound, Math.min(maxBound - span, Math.trunc(rawStartMin)));
  return {
    viewportStartMin: start,
    viewportSpanMin: span,
  };
}

function computeInlineGhostPreview(
  state: Pick<
    TimelineSessionState,
    "horizonDays" | "dayInPointMin" | "dayOutPointMin" | "playheadMin" | "anchors" | "storyline"
  >,
  clipId: string,
):
  | {
      readonly ghostSlices: readonly ScheduledSlice[];
      readonly ghostOverflowItem: OverflowItem | null;
    }
  | undefined {
  const targetExists = state.storyline.some((clip) => clip.id === clipId);
  if (!targetExists) {
    return undefined;
  }

  const alternateClips: StorylineClip[] = state.storyline.map((clip) => {
    if (clip.id !== clipId) {
      return clip;
    }
    const alternatePolicy: SplitPolicy =
      clip.splitPolicy === "AUTO_SPLIT" ? "JUMP_OVER" : "AUTO_SPLIT";
    return {
      ...clip,
      splitPolicy: alternatePolicy,
    };
  });

  const nightAnchors = buildNightOffHoursAnchors(
    state.horizonDays,
    DEFAULT_DAILY_IN_MIN,
    DEFAULT_DAILY_OUT_MIN,
  );
  const altLayout = solveTimeline({
    dayInPointMin: state.dayInPointMin,
    dayOutPointMin: state.dayOutPointMin,
    playheadMin: state.playheadMin,
    anchors: nightAnchors.length > 0 ? [...state.anchors, ...nightAnchors] : state.anchors,
    clips: alternateClips,
  });

  const ghostSlices = altLayout.scheduledSlices.filter((slice) => slice.clipId === clipId);
  const ghostOverflowItem = altLayout.overflowPool.find((item) => item.clipId === clipId) ?? null;

  return {
    ghostSlices,
    ghostOverflowItem,
  };
}

function captureSnapshot(state: TimelineSessionState): UndoableSnapshot {
  return {
    mode: state.mode,
    dayDate: state.dayDate,
    dayInPointMin: state.dayInPointMin,
    dayOutPointMin: state.dayOutPointMin,
    playheadMin: state.playheadMin,
    anchors: state.anchors,
    storyline: state.storyline,
    mediaPool: state.mediaPool,
    layout: state.layout,
    durationObservations: state.durationObservations,
  };
}

function commitMutation(
  prevState: TimelineSessionState,
  nextState: TimelineSessionState,
): TimelineSessionState {
  const nextUndoStack = [...prevState.undoStack, captureSnapshot(prevState)].slice(
    -MAX_HISTORY_SNAPSHOTS,
  );

  let ghostPreviewClipId = nextState.ghostPreviewClipId;
  let ghostSlices: readonly ScheduledSlice[] = [];
  let ghostOverflowItem: OverflowItem | null = null;

  if (ghostPreviewClipId !== null) {
    const recomputedGhost = computeInlineGhostPreview(nextState, ghostPreviewClipId);
    if (recomputedGhost !== undefined) {
      ghostSlices = recomputedGhost.ghostSlices;
      ghostOverflowItem = recomputedGhost.ghostOverflowItem;
    } else {
      ghostPreviewClipId = null;
    }
  }

  return {
    ...nextState,
    ghostPreviewClipId,
    ghostSlices,
    ghostOverflowItem,
    undoStack: nextUndoStack,
    redoStack: [],
    canUndo: nextUndoStack.length > 0,
    canRedo: false,
  };
}

function recomputeLayout(state: TimelineSessionState): TimelineSessionState {
  const nightAnchors = buildNightOffHoursAnchors(
    state.horizonDays,
    DEFAULT_DAILY_IN_MIN,
    DEFAULT_DAILY_OUT_MIN,
  );
  const layout = solveTimeline({
    dayInPointMin: state.dayInPointMin,
    dayOutPointMin: state.dayOutPointMin,
    playheadMin: state.playheadMin,
    anchors: nightAnchors.length > 0 ? [...state.anchors, ...nightAnchors] : state.anchors,
    clips: state.storyline,
  });
  return { ...state, layout };
}

function allocateUniqueId(
  baseId: string,
  storyline: readonly StorylineTask[],
  mediaPool: readonly MediaPoolItem[],
): string {
  const taken = new Set<string>();
  for (const clip of storyline) {
    taken.add(clip.id);
  }
  for (const item of mediaPool) {
    taken.add(item.id);
  }
  if (!taken.has(baseId)) {
    return baseId;
  }
  let idx = 2;
  while (taken.has(`${baseId}-${idx}`)) {
    idx += 1;
  }
  return `${baseId}-${idx}`;
}

function slugifyIdentifier(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return slug.length > 0 ? slug : "item";
}

export function formatTimecodeMin(totalMinutes: number, horizonDays: number = 1): string {
  if (horizonDays > 1) {
    return formatWeekMinuteLabel(totalMinutes, horizonDays);
  }
  const normalized = Math.max(0, Math.trunc(totalMinutes));
  const hours = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const hh = String(hours).padStart(2, "0");
  const mm = String(mins).padStart(2, "0");
  return `${hh}:${mm}`;
}
