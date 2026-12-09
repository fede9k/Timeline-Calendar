import { describe, expect, it } from "vitest";
import { parseICSFeed } from "../src/domain/icsParser";
import { applySessionAction, createTimelineSession } from "../src/domain/sessionFsm";
import {
  addDaysToIsoDate,
  formatDayHeaderItalian,
  formatWeekMinuteLabel,
  MINUTES_PER_DAY,
  MINUTES_PER_WEEK,
  realMinuteToVisual,
  visualToRealMinute,
} from "../src/domain/weekProjection";

describe("7-Day Continuous Week Projection & Night-Compression Bijection", () => {
  it("is an exact monotonic bijection across all 10,080 minutes of a 7-day week", () => {
    let prevVis = -1;
    for (let m = 0; m <= MINUTES_PER_WEEK; m += 15) {
      const vis = realMinuteToVisual(m, true);
      expect(vis).toBeGreaterThan(prevVis);
      prevVis = vis;

      const roundTrip = visualToRealMinute(vis, true);
      expect(Math.round(roundTrip)).toBe(m);
    }
  });

  it("formats Italian week headers and continuous timecodes accurately", () => {
    expect(addDaysToIsoDate("2026-03-16", 0)).toBe("2026-03-16");
    expect(addDaysToIsoDate("2026-03-16", 6)).toBe("2026-03-22");
    expect(formatDayHeaderItalian("2026-03-16", 0)).toBe("LUN 16/03");
    expect(formatDayHeaderItalian("2026-03-16", 3)).toBe("GIO 19/03");
    expect(formatDayHeaderItalian("2026-03-16", 6)).toBe("DOM 22/03");

    expect(formatWeekMinuteLabel(540, 7)).toBe("LUN 09:00");
    expect(formatWeekMinuteLabel(MINUTES_PER_DAY + 870, 7)).toBe("MAR 14:30");
    expect(formatWeekMinuteLabel(4 * MINUTES_PER_DAY + 1080, 7)).toBe("VEN 18:00");
  });

  it("parses multi-day .ics feeds across all 7 days of the continuous week", () => {
    const multiDayIcs = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:wed-banner",
      "DTSTART;VALUE=DATE:20260318",
      "DTEND;VALUE=DATE:20260319",
      "SUMMARY:Rilascio Mercoledì",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:fri-demo",
      "DTSTART:20260320T150000Z",
      "DTEND:20260320T160000Z",
      "ORGANIZER:mailto:lead@example.com",
      "ATTENDEE:mailto:guest@example.com",
      "SUMMARY:Demo Settimanale Venerdì",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const parsed = parseICSFeed(multiDayIcs, "2026-03-16", 7);
    expect(parsed.anchors).toHaveLength(2);
    expect(parsed.anchors[0]).toMatchObject({
      id: "wed-banner",
      isAllDay: true,
      startMin: 2 * 1440,
      endMin: 3 * 1440,
    });
    expect(parsed.anchors[1]).toMatchObject({
      id: "fri-demo",
      class: "HARD_LOCKED_ANCHOR",
      startMin: 4 * 1440 + 900,
      endMin: 4 * 1440 + 960,
    });
  });

  it("cascades Monday overflow across night off-hours into Tuesday 09:00 in a 7-day continuous week session", () => {
    const weekSession = createTimelineSession({
      dayDate: "2026-03-16",
      horizonDays: 7,
      dayInPointMin: 540,
      dayOutPointMin: 6 * 1440 + 1140, // Dom 19:00 = 9780
      playheadMin: 1080, // Lun 18:00
      anchors: [],
      storyline: [
        {
          id: "cross-day",
          title: "Blocco Continuo Lun-Mar",
          firstFrame: "Apri file",
          targetDurationMin: 120,
          minViableSliceMin: 15,
          splitPolicy: "AUTO_SPLIT",
        },
        {
          id: "thu-pinned",
          title: "Blocco Giovedì",
          firstFrame: "Apri test",
          targetDurationMin: 60,
          minViableSliceMin: 15,
          splitPolicy: "AUTO_SPLIT",
          earliestStartMin: 3 * 1440 + 540, // Gio 09:00 = 4860
        },
      ],
    });

    // 60m Lun 18:00-19:00 [1080..1140] + 60m Mar 09:00-10:00 [1980..2040], then Gio 09:00-10:00 [4860..4920]
    expect(weekSession.layout.scheduledSlices).toEqual([
      { clipId: "cross-day", sliceIndex: 0, startMin: 1080, endMin: 1140, durationMin: 60 },
      { clipId: "cross-day", sliceIndex: 1, startMin: 1980, endMin: 2040, durationMin: 60 },
      { clipId: "thu-pinned", sliceIndex: 0, startMin: 4860, endMin: 4920, durationMin: 60 },
    ]);

    const zoomed = applySessionAction(weekSession, {
      type: "FOCUS_WEEK_DAY",
      dayOffset: 3,
      zoomSpanMin: 1440,
    });
    expect(zoomed.viewportStartMin).toBe(3 * 1440);
    expect(zoomed.viewportSpanMin).toBe(1440);
  });
});
