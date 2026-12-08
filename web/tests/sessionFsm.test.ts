import { describe, expect, it } from "vitest";
import {
  canvasCoordToMinute,
  DESKTOP_CANVAS_CSS_HEIGHT,
  MOBILE_CANVAS_CSS_HEIGHT,
} from "../src/adapters/canvas/TimelineCanvasRenderer";
import {
  applySessionAction,
  createTimelineSession,
  MAX_HISTORY_SNAPSHOTS,
  resolveVisibleTimeWindow,
} from "../src/domain/sessionFsm";

describe("Timeline Session FSM (PLANNING <-> EXECUTING, Undo/Redo, Ghost Preview & Ergonomics)", () => {
  const baseSession = () =>
    createTimelineSession({
      dayInPointMin: 540,
      dayOutPointMin: 660, // 2h window for compact overflow test
      playheadMin: 540,
      anchors: [],
      storyline: [
        {
          id: "t1",
          title: "Core Solver Task",
          firstFrame: "Open solver.ts",
          targetDurationMin: 60,
          minViableSliceMin: 15,
          splitPolicy: "AUTO_SPLIT",
        },
        {
          id: "t2",
          title: "Follow-up Review",
          firstFrame: "Run dev.py check",
          targetDurationMin: 50,
          minViableSliceMin: 15,
          splitPolicy: "AUTO_SPLIT",
        },
      ],
    });

  it("transitions cleanly between PLANNING and EXECUTING", () => {
    const s0 = baseSession();
    expect(s0.mode).toBe("PLANNING");
    const s1 = applySessionAction(s0, { type: "ENTER_PLAY_MODE" });
    expect(s1.mode).toBe("EXECUTING");
    const s2 = applySessionAction(s1, { type: "EXIT_PLAY_MODE" });
    expect(s2.mode).toBe("PLANNING");
  });

  it("pushes excess duration into non-punitive overflowPool on +15m Push Ripple", () => {
    const s0 = baseSession();
    expect(s0.layout.overflowPool).toHaveLength(0);

    const s1 = applySessionAction(s0, { type: "PUSH_RIPPLE_15M" });
    expect(s1.layout.scheduledSlices).toHaveLength(1);
    expect(s1.layout.overflowPool).toEqual([
      { clipId: "t2", remainingDurationMin: 50, hadPartialSchedule: false },
    ]);
  });

  it("pulls subsequent storyline blocks earlier and records Empirical Duration Mirror observation on COMPLETE_ACTIVE_EARLY", () => {
    const s0 = baseSession();
    const s1 = applySessionAction(s0, {
      type: "COMPLETE_ACTIVE_EARLY",
      completedAtMin: 575,
    });
    expect(s1.layout.scheduledSlices[0]).toEqual({
      clipId: "t2",
      sliceIndex: 0,
      startMin: 575,
      endMin: 625,
      durationMin: 50,
    });
    expect(s1.durationObservations).toEqual([
      {
        taskId: "t1",
        title: "Core Solver Task",
        plannedDurationMin: 60,
        actualDurationMin: 35,
      },
    ]);
  });

  it("cuts an immediate 5m slice and returns remainder to mediaPool on MICRO_SLICE_5M", () => {
    const s0 = baseSession();
    const s1 = applySessionAction(s0, { type: "MICRO_SLICE_5M" });
    expect(s1.layout.scheduledSlices[0]?.durationMin).toBe(5);
    expect(s1.mediaPool).toHaveLength(1);
    expect(s1.mediaPool[0]?.durationMin).toBe(55);
  });

  it("maintains deterministic bounded Undo / Redo history (max 50 snapshots)", () => {
    const s0 = baseSession();
    expect(s0.canUndo).toBe(false);
    expect(s0.canRedo).toBe(false);

    const s1 = applySessionAction(s0, { type: "PUSH_RIPPLE_15M" });
    expect(s1.canUndo).toBe(true);
    expect(s1.storyline[0]?.targetDurationMin).toBe(75);

    const sUndone = applySessionAction(s1, { type: "UNDO" });
    expect(sUndone.canUndo).toBe(false);
    expect(sUndone.canRedo).toBe(true);
    expect(sUndone.storyline[0]?.targetDurationMin).toBe(60);

    const sRedone = applySessionAction(sUndone, { type: "REDO" });
    expect(sRedone.canUndo).toBe(true);
    expect(sRedone.canRedo).toBe(false);
    expect(sRedone.storyline[0]?.targetDurationMin).toBe(75);

    // Verify 50-snapshot bound
    let current = createTimelineSession({
      dayInPointMin: 540,
      dayOutPointMin: 1200,
      playheadMin: 540,
      anchors: [],
      storyline: s0.storyline,
    });
    for (let i = 1; i <= 62; i += 1) {
      current = applySessionAction(current, {
        type: "SCRUB_PLAYHEAD",
        playheadMin: 540 + i,
      });
    }
    expect(current.undoStack).toHaveLength(MAX_HISTORY_SNAPSHOTS);
  });

  it("toggles Split Policy (AUTO_SPLIT <-> JUMP_OVER) and computes inline 1D Ghost Preview slices", () => {
    const sessionWithAnchor = createTimelineSession({
      dayInPointMin: 540,
      dayOutPointMin: 900,
      playheadMin: 540,
      anchors: [
        {
          id: "sync-anchor",
          class: "HARD_LOCKED_ANCHOR",
          startMin: 580,
          endMin: 640,
          preBufferMin: 0,
          postBufferMin: 0,
          isAllDay: false,
          isTransparent: false,
        },
      ],
      storyline: [
        {
          id: "deep-work",
          title: "Deep Architecture Block",
          firstFrame: "Open ADR-01",
          targetDurationMin: 90,
          minViableSliceMin: 15,
          splitPolicy: "AUTO_SPLIT",
        },
      ],
    });

    // Under AUTO_SPLIT: 40m before anchor [540..580] + 50m after anchor [640..690]
    expect(sessionWithAnchor.layout.scheduledSlices).toEqual([
      { clipId: "deep-work", sliceIndex: 0, startMin: 540, endMin: 580, durationMin: 40 },
      { clipId: "deep-work", sliceIndex: 1, startMin: 640, endMin: 690, durationMin: 50 },
    ]);

    // Hover Ghost Preview shows alternate JUMP_OVER placement [640..730] inline
    const previewState = applySessionAction(sessionWithAnchor, {
      type: "SET_GHOST_PREVIEW_CLIP",
      clipId: "deep-work",
    });
    expect(previewState.ghostPreviewClipId).toBe("deep-work");
    expect(previewState.ghostSlices).toEqual([
      { clipId: "deep-work", sliceIndex: 0, startMin: 640, endMin: 730, durationMin: 90 },
    ]);
    expect(previewState.canUndo).toBe(false); // Hover preview never pollutes Undo history

    // Toggling Split Policy commits JUMP_OVER and updates Ghost Preview to show AUTO_SPLIT slices
    const toggled = applySessionAction(previewState, {
      type: "TOGGLE_CLIP_SPLIT_POLICY",
      clipId: "deep-work",
    });
    expect(toggled.storyline[0]?.splitPolicy).toBe("JUMP_OVER");
    expect(toggled.layout.scheduledSlices).toEqual([
      { clipId: "deep-work", sliceIndex: 0, startMin: 640, endMin: 730, durationMin: 90 },
    ]);
    expect(toggled.ghostSlices).toEqual([
      { clipId: "deep-work", sliceIndex: 0, startMin: 540, endMin: 580, durationMin: 40 },
      { clipId: "deep-work", sliceIndex: 1, startMin: 640, endMin: 690, durationMin: 50 },
    ]);
  });

  it("creates Media Pool items, promotes them to 1D Storyline, and returns clips to Media Pool", () => {
    const s0 = createTimelineSession({
      dayInPointMin: 540,
      dayOutPointMin: 840,
      playheadMin: 540,
      anchors: [],
      storyline: [],
    });

    const s1 = applySessionAction(s0, {
      type: "ADD_MEDIA_POOL_ITEM",
      id: "pool-rls",
      title: "Verify RLS Policies",
      firstFrame: "Run go test ./internal/adapters/postgres/...",
      durationMin: 45,
    });
    expect(s1.mediaPool).toHaveLength(1);
    expect(s1.storyline).toHaveLength(0);

    const s2 = applySessionAction(s1, {
      type: "SCHEDULE_POOL_ITEM",
      poolItemId: "pool-rls",
    });
    expect(s2.mediaPool).toHaveLength(0);
    expect(s2.storyline).toHaveLength(1);
    expect(s2.layout.scheduledSlices).toEqual([
      { clipId: "pool-rls", sliceIndex: 0, startMin: 540, endMin: 585, durationMin: 45 },
    ]);

    const s3 = applySessionAction(s2, {
      type: "RETURN_CLIP_TO_POOL",
      clipId: "pool-rls",
    });
    expect(s3.storyline).toHaveLength(0);
    expect(s3.mediaPool).toHaveLength(1);
    expect(s3.mediaPool[0]?.durationMin).toBe(45);
  });

  it("imports RFC 5545 .ics feeds idempotently via IMPORT_ICS_TEXT and supports 1-gesture UNDO", () => {
    const s0 = baseSession();
    const ics = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:ext-standup",
      "DTSTART:20260316T093000Z",
      "DTEND:20260316T100000Z",
      "SUMMARY:External Standup",
      "END:VEVENT",
      "BEGIN:VTODO",
      "UID:todo-1",
      "SUMMARY:Check AEAD Nonce",
      "DURATION:PT20M",
      "END:VTODO",
      "END:VCALENDAR",
    ].join("\r\n");

    const s1 = applySessionAction(s0, {
      type: "IMPORT_ICS_TEXT",
      rawIcs: ics,
      targetDate: "2026-03-16",
    });
    expect(s1.anchors).toHaveLength(1);
    expect(s1.anchors[0]?.class).toBe("HARD_LOCKED_ANCHOR");
    expect(s1.mediaPool).toHaveLength(1);

    // Re-importing same feed does not duplicate anchors or VTODO pool items
    const s2 = applySessionAction(s1, {
      type: "IMPORT_ICS_TEXT",
      rawIcs: ics,
      targetDate: "2026-03-16",
    });
    expect(s2.anchors).toHaveLength(1);
    expect(s2.mediaPool).toHaveLength(1);

    // Undo restores clean pre-import state
    const sUndone = applySessionAction(applySessionAction(s2, { type: "UNDO" }), {
      type: "UNDO",
    });
    expect(sUndone.anchors).toHaveLength(0);
    expect(sUndone.mediaPool).toHaveLength(0);
  });

  it("manages Desktop vs Mobile Vertical layout, 3 discrete zoom windows, and Canvas coordinate conversion", () => {
    const s0 = createTimelineSession({
      dayInPointMin: 540, // 09:00
      dayOutPointMin: 1140, // 19:00
      playheadMin: 720, // 12:00
      anchors: [],
      storyline: [],
    });

    const sMobile = applySessionAction(
      applySessionAction(s0, { type: "SET_VIEW_LAYOUT", viewLayout: "MOBILE_VERTICAL" }),
      { type: "SET_MOBILE_ZOOM", mobileZoom: "FOCUS_2H" },
    );
    expect(sMobile.viewLayout).toBe("MOBILE_VERTICAL");
    expect(sMobile.mobileZoom).toBe("FOCUS_2H");

    expect(
      resolveVisibleTimeWindow({
        dayInPointMin: sMobile.dayInPointMin,
        dayOutPointMin: sMobile.dayOutPointMin,
        playheadMin: sMobile.playheadMin,
        viewLayout: sMobile.viewLayout,
        mobileZoom: "FOCUS_2H",
      }),
    ).toEqual({ windowStartMin: 660, windowEndMin: 780 });

    expect(
      resolveVisibleTimeWindow({
        dayInPointMin: sMobile.dayInPointMin,
        dayOutPointMin: sMobile.dayOutPointMin,
        playheadMin: 550,
        viewLayout: sMobile.viewLayout,
        mobileZoom: "WORKDAY_8H",
      }),
    ).toEqual({ windowStartMin: 540, windowEndMin: 1020 });

    // Horizontal midpoint coordinate conversion -> 14:00 (840m)
    const desktopMidMin = canvasCoordToMinute({
      offsetX: 470, // padLeft=20, usableW=900 -> midpoint=470
      offsetY: 100,
      cssWidth: 940,
      cssHeight: DESKTOP_CANVAS_CSS_HEIGHT,
      dayInPointMin: 540,
      dayOutPointMin: 1140,
      playheadMin: 720,
      viewLayout: "DESKTOP_HORIZONTAL",
      mobileZoom: "WORKDAY_8H",
    });
    expect(desktopMidMin).toBe(840);

    // Mobile vertical midpoint inside FOCUS_2H [660..780] -> 12:00 (720m)
    const usableVerticalH = MOBILE_CANVAS_CSS_HEIGHT - 38 - 20;
    const mobileMidMin = canvasCoordToMinute({
      offsetX: 180,
      offsetY: 38 + usableVerticalH / 2,
      cssWidth: 390,
      cssHeight: MOBILE_CANVAS_CSS_HEIGHT,
      dayInPointMin: 540,
      dayOutPointMin: 1140,
      playheadMin: 720,
      viewLayout: "MOBILE_VERTICAL",
      mobileZoom: "FOCUS_2H",
    });
    expect(mobileMidMin).toBe(720);
  });
});
