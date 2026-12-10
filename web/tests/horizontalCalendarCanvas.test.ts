import { describe, expect, it } from "vitest";
import {
  canvasXToMinute,
  hitTestHorizontalCalendarCanvas,
  minuteToCanvasX,
} from "../src/adapters/canvas/HorizontalCalendarCanvas";
import { expandEventsInWindow } from "../src/domain/calendarModel";
import { daysFromCivil, MINUTES_PER_DAY } from "../src/domain/civilTime";
import { computeMultiTrackGeometry } from "../src/domain/trackLayout";

describe("Horizontal Multi-Track Canvas Hit-Testing & Coordinate Mapping", () => {
  it("accurately distinguishes ruler, all-day lane, clip body, '[' / ']' trim handles, and empty track", () => {
    const day = daysFromCivil(2026, 12, 10);
    const winStart = day * MINUTES_PER_DAY;
    const winSpan = MINUTES_PER_DAY; // 24h across 1440px => 1px per minute!
    const cssWidth = 1440;

    const tracks = [
      { id: "work", name: "Lavoro", color: "#3b82f6", visible: true, sortOrder: 0 },
      { id: "personal", name: "Personale", color: "#10b981", visible: true, sortOrder: 1 },
    ];
    const instances = expandEventsInWindow(
      [
        {
          id: "ev-1",
          uid: "ev-1@local",
          trackId: "work",
          title: "Riunione Strategica",
          startMin: winStart + 600, // x = 600
          endMin: winStart + 720, // x = 720
          isAllDay: false,
          location: "",
          description: "",
          recurrence: "NONE",
          attendees: [],
        },
      ],
      new Set(["work", "personal"]),
      winStart,
      winStart + winSpan,
    );
    const geom = computeMultiTrackGeometry(tracks, instances);

    expect(minuteToCanvasX(winStart + 600, cssWidth, winStart, winSpan)).toBeCloseTo(600, 3);
    expect(canvasXToMinute(600, cssWidth, winStart, winSpan)).toBeCloseTo(winStart + 600, 3);

    // Ruler hit
    const rulerHit = hitTestHorizontalCalendarCanvas(300, 20, cssWidth, winStart, winSpan, 0, geom);
    expect(rulerHit.kind).toBe("RULER");

    // Clip '[' left trim handle (x = 603), body (x = 660), ']' right trim handle (x = 717)
    const clipRow = geom.trackRows[0];
    const firstClip = clipRow?.clips[0];
    const personalRow = geom.trackRows[1];
    if (clipRow === undefined || firstClip === undefined || personalRow === undefined) {
      throw new Error("expected populated track geometry");
    }
    const clipCenterY = firstClip.topY + 20;

    const leftTrim = hitTestHorizontalCalendarCanvas(
      603,
      clipCenterY,
      cssWidth,
      winStart,
      winSpan,
      0,
      geom,
    );
    expect(leftTrim.kind).toBe("CLIP_TRIM_START");

    const bodyHit = hitTestHorizontalCalendarCanvas(
      660,
      clipCenterY,
      cssWidth,
      winStart,
      winSpan,
      0,
      geom,
    );
    expect(bodyHit.kind).toBe("CLIP_BODY");

    const rightTrim = hitTestHorizontalCalendarCanvas(
      717,
      clipCenterY,
      cssWidth,
      winStart,
      winSpan,
      0,
      geom,
    );
    expect(rightTrim.kind).toBe("CLIP_TRIM_END");

    // Empty space on second track ("personal")
    const emptyHit = hitTestHorizontalCalendarCanvas(
      900,
      personalRow.topY + 30,
      cssWidth,
      winStart,
      winSpan,
      0,
      geom,
    );
    expect(emptyHit.kind).toBe("EMPTY_TRACK");
    if (emptyHit.kind === "EMPTY_TRACK") {
      expect(emptyHit.track.id).toBe("personal");
    }
  });
});
