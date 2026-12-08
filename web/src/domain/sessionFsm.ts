import {
  type Anchor,
  type SolveOutput,
  type SplitPolicy,
  type StorylineClip,
  solveTimeline,
} from "./solver";

export type SessionMode = "PLANNING" | "EXECUTING";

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

export interface TimelineSessionState {
  readonly mode: SessionMode;
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly anchors: readonly Anchor[];
  readonly storyline: readonly StorylineTask[];
  readonly mediaPool: readonly MediaPoolItem[];
  readonly layout: SolveOutput;
}

export type SessionAction =
  | { readonly type: "ENTER_PLAY_MODE" }
  | { readonly type: "EXIT_PLAY_MODE" }
  | { readonly type: "SCRUB_PLAYHEAD"; readonly playheadMin: number }
  | { readonly type: "PUSH_RIPPLE_15M" }
  | { readonly type: "COMPLETE_ACTIVE_EARLY"; readonly completedAtMin: number }
  | { readonly type: "MICRO_SLICE_5M" }
  | {
      readonly type: "ADJUST_ANCHOR_BUFFER";
      readonly anchorId: string;
      readonly preBufferMin: number;
      readonly postBufferMin: number;
    };

export function createTimelineSession(params: {
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly anchors: readonly Anchor[];
  readonly storyline: readonly StorylineTask[];
  readonly mediaPool?: readonly MediaPoolItem[];
}): TimelineSessionState {
  const layout = solveTimeline({
    dayInPointMin: params.dayInPointMin,
    dayOutPointMin: params.dayOutPointMin,
    playheadMin: params.playheadMin,
    anchors: params.anchors,
    clips: params.storyline,
  });

  return {
    mode: "PLANNING",
    dayInPointMin: params.dayInPointMin,
    dayOutPointMin: params.dayOutPointMin,
    playheadMin: params.playheadMin,
    anchors: params.anchors,
    storyline: params.storyline,
    mediaPool: params.mediaPool ?? [],
    layout,
  };
}

export function applySessionAction(
  state: TimelineSessionState,
  action: SessionAction,
): TimelineSessionState {
  switch (action.type) {
    case "ENTER_PLAY_MODE": {
      if (state.layout.scheduledSlices.length === 0) {
        return state;
      }
      return { ...state, mode: "EXECUTING" };
    }
    case "EXIT_PLAY_MODE": {
      return { ...state, mode: "PLANNING" };
    }
    case "SCRUB_PLAYHEAD": {
      const clamped = Math.max(
        state.dayInPointMin,
        Math.min(state.dayOutPointMin, Math.trunc(action.playheadMin)),
      );
      return recomputeLayout({ ...state, playheadMin: clamped });
    }
    case "PUSH_RIPPLE_15M": {
      const activeId = state.layout.scheduledSlices[0]?.clipId;
      if (activeId === undefined) {
        return state;
      }
      const updatedStoryline = state.storyline.map((task) =>
        task.id === activeId ? { ...task, targetDurationMin: task.targetDurationMin + 15 } : task,
      );
      return recomputeLayout({ ...state, storyline: updatedStoryline });
    }
    case "COMPLETE_ACTIVE_EARLY": {
      const activeId = state.layout.scheduledSlices[0]?.clipId;
      if (activeId === undefined) {
        return state;
      }
      const nextPlayhead = Math.max(
        state.dayInPointMin,
        Math.min(state.dayOutPointMin, Math.trunc(action.completedAtMin)),
      );
      const remainingStoryline = state.storyline.filter((task) => task.id !== activeId);
      const nextState = recomputeLayout({
        ...state,
        playheadMin: nextPlayhead,
        storyline: remainingStoryline,
      });
      if (nextState.layout.scheduledSlices.length === 0) {
        return { ...nextState, mode: "PLANNING" };
      }
      return nextState;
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
      const microTask: StorylineTask = {
        id: `${targetTask.id}-micro5m`,
        title: `${targetTask.title} (5m Initiation Slice)`,
        firstFrame: targetTask.firstFrame,
        targetDurationMin: 5,
        minViableSliceMin: 5,
        splitPolicy: "JUMP_OVER" satisfies SplitPolicy,
      };
      const nextStoryline = state.storyline.map((task) =>
        task.id === activeId ? microTask : task,
      );
      const deferredItem: MediaPoolItem = {
        id: `${targetTask.id}-pool`,
        parentTaskId: targetTask.id,
        title: targetTask.title,
        firstFrame: targetTask.firstFrame,
        durationMin: remainderMin,
      };

      return recomputeLayout({
        ...state,
        storyline: nextStoryline,
        mediaPool: [...state.mediaPool, deferredItem],
      });
    }
    case "ADJUST_ANCHOR_BUFFER": {
      const pre = Math.max(0, Math.min(240, Math.trunc(action.preBufferMin)));
      const post = Math.max(0, Math.min(240, Math.trunc(action.postBufferMin)));
      const nextAnchors = state.anchors.map((anc) =>
        anc.id === action.anchorId ? { ...anc, preBufferMin: pre, postBufferMin: post } : anc,
      );
      return recomputeLayout({ ...state, anchors: nextAnchors });
    }
  }
}

function recomputeLayout(state: TimelineSessionState): TimelineSessionState {
  const layout = solveTimeline({
    dayInPointMin: state.dayInPointMin,
    dayOutPointMin: state.dayOutPointMin,
    playheadMin: state.playheadMin,
    anchors: state.anchors,
    clips: state.storyline,
  });
  return { ...state, layout };
}

export function formatTimecodeMin(totalMinutes: number): string {
  const normalized = Math.max(0, Math.trunc(totalMinutes));
  const hours = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const hh = String(hours).padStart(2, "0");
  const mm = String(mins).padStart(2, "0");
  return `${hh}:${mm}`;
}
