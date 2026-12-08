import { describe, expect, it } from "vitest";
import { applySessionAction, createTimelineSession } from "../src/domain/sessionFsm";

describe("Timeline Session FSM (PLANNING <-> EXECUTING)", () => {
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
    const s0 = baseSession(); // 60 + 50 = 110m inside 120m window -> 0 overflow
    expect(s0.layout.overflowPool).toHaveLength(0);

    const s1 = applySessionAction(s0, { type: "PUSH_RIPPLE_15M" }); // 75 + 50 = 125m -> 5m overflow? Wait: 120 - 75 = 45m gap; 50 - 45 = 5m < 15m crumb prevention -> full 50m overflows!
    expect(s1.layout.scheduledSlices).toHaveLength(1);
    expect(s1.layout.overflowPool).toEqual([
      { clipId: "t2", remainingDurationMin: 50, hadPartialSchedule: false },
    ]);
  });

  it("pulls subsequent storyline blocks earlier on COMPLETE_ACTIVE_EARLY (Pull Ripple)", () => {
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
  });

  it("cuts an immediate 5m slice and returns remainder to mediaPool on MICRO_SLICE_5M", () => {
    const s0 = baseSession();
    const s1 = applySessionAction(s0, { type: "MICRO_SLICE_5M" });
    expect(s1.layout.scheduledSlices[0]?.durationMin).toBe(5);
    expect(s1.mediaPool).toHaveLength(1);
    expect(s1.mediaPool[0]?.durationMin).toBe(55);
  });
});
