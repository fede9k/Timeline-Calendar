import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "../src/app/App";
import { applySessionAction, createTimelineSession } from "../src/domain/sessionFsm";

describe("App Surface Isolation (PLANNING Edit Mode vs EXECUTING Play Mode)", () => {
  it("exposes proportional Canvas, Undo/Redo, Media Pool, Zero-Modal .ics controls, and non-punitive Overflow Pool in Edit Mode", () => {
    const html = renderToStaticMarkup(<App />);

    expect(html).toContain("<canvas");
    expect(html).toContain("Undo");
    expect(html).toContain("Redo");
    expect(html).toContain("Import .ics File");
    expect(html).toContain("Load Sample .ics Feed");
    expect(html).toContain("Uncut Media Pool");
    expect(html).toContain("End-of-Day Overflow Pool (Held for Next Morning Assembly)");
    expect(html).toContain("Desktop Horizontal NLE");
    expect(html).toContain("Mobile 1-Thumb Vertical");
  });

  it("hides timeline Canvas and all editing/pool/import/zoom controls in Play Mode (EXECUTING)", () => {
    const base = createTimelineSession({
      dayInPointMin: 540,
      dayOutPointMin: 1140,
      playheadMin: 540,
      anchors: [],
      storyline: [
        {
          id: "focus-1",
          title: "Verify Dual-Layer AEAD",
          firstFrame: "Open envelope.go SealRecord()",
          targetDurationMin: 45,
          minViableSliceMin: 15,
          splitPolicy: "AUTO_SPLIT",
        },
      ],
    });
    const executingState = applySessionAction(base, { type: "ENTER_PLAY_MODE" });
    const html = renderToStaticMarkup(<App initialState={executingState} />);

    // Strictly isolated Play Mode surface
    expect(html).toContain("PLAY MODE (EXECUTING)");
    expect(html).toContain("Verify Dual-Layer AEAD");
    expect(html).toContain("Open envelope.go SealRecord()");
    expect(html).toContain("First Frame (Immediate Physical Step)");
    expect(html).toContain("Silent Spatial Progress");
    expect(html).toContain("Undo");
    expect(html).toContain("Return to Edit Mode");
    expect(html).toContain("+15m Push Ripple");
    expect(html).toContain("Complete Early (Pull Ripple)");
    expect(html).toContain("Micro-Slice 5m");

    // Zero timeline / editing / import / pool / zoom clutter
    expect(html).not.toContain("<canvas");
    expect(html).not.toContain("Uncut Media Pool");
    expect(html).not.toContain("End-of-Day Overflow Pool");
    expect(html).not.toContain("Import .ics File");
    expect(html).not.toContain("Load Sample .ics Feed");
    expect(html).not.toContain("Desktop Horizontal NLE");
    expect(html).not.toContain("Mobile 1-Thumb Vertical");
  });
});
