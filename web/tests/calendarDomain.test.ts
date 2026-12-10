import { describe, expect, it } from "vitest";
import { parseCalendarIcs, serializeCalendarToIcs } from "../src/domain/calendarIcs";
import { expandEventsInWindow } from "../src/domain/calendarModel";
import { applyCalendarAction, createCalendarSession } from "../src/domain/calendarSession";
import {
  civilDateTimeToMin,
  civilFromDays,
  daysFromCivil,
  MINUTES_PER_DAY,
  minToCivilDateTime,
  weekdayMondayZero,
} from "../src/domain/civilTime";
import { computeMultiTrackGeometry, snapTimelineMinute } from "../src/domain/trackLayout";

describe("Horizontal Multi-Track Calendar Domain (Civil Time, Fixed-Time Events, Blade, .ics)", () => {
  it("bijectively converts civil calendar dates across leap years and month boundaries", () => {
    const dec10 = daysFromCivil(2026, 12, 10);
    expect(civilFromDays(dec10)).toEqual({ year: 2026, month: 12, day: 10 });
    // 2026-12-10 is Thursday -> index 3 (0=LUN..6=DOM)
    expect(weekdayMondayZero(dec10)).toBe(3);

    const leapFeb29 = civilDateTimeToMin(2028, 2, 29, 14, 45);
    expect(minToCivilDateTime(leapFeb29)).toEqual({
      year: 2028,
      month: 2,
      day: 29,
      hour: 14,
      minute: 45,
    });
  });

  it("never ripples or displaces other events when creating, moving, trimming, or splitting an event", () => {
    const todayIdx = daysFromCivil(2026, 12, 10);
    let state = createCalendarSession({
      todayDayIndex: todayIdx,
      nowEpochMin: todayIdx * MINUTES_PER_DAY + 10 * 60,
      tracks: [
        { id: "work", name: "Lavoro", color: "#3b82f6", visible: true, sortOrder: 0 },
        { id: "personal", name: "Personale", color: "#10b981", visible: true, sortOrder: 1 },
      ],
      events: [
        {
          id: "fixed-a",
          uid: "fixed-a@local",
          trackId: "work",
          title: "Riunione Mattina",
          startMin: todayIdx * MINUTES_PER_DAY + 600, // 10:00
          endMin: todayIdx * MINUTES_PER_DAY + 660, // 11:00
          isAllDay: false,
          location: "",
          description: "",
          recurrence: "NONE",
          attendees: [],
        },
      ],
    });

    // Create an overlapping event at 10:30-12:00 on the same track: fixed-a MUST remain at 10:00-11:00!
    state = applyCalendarAction(state, {
      type: "CREATE_EVENT",
      id: "fixed-b",
      trackId: "work",
      title: "Call Sovrapposta",
      startMin: todayIdx * MINUTES_PER_DAY + 630,
      endMin: todayIdx * MINUTES_PER_DAY + 720,
      isAllDay: false,
    });

    const evA = state.events.find((e) => e.id === "fixed-a");
    const evB = state.events.find((e) => e.id === "fixed-b");
    expect(evA?.startMin).toBe(todayIdx * MINUTES_PER_DAY + 600);
    expect(evA?.endMin).toBe(todayIdx * MINUTES_PER_DAY + 660);
    expect(evB?.startMin).toBe(todayIdx * MINUTES_PER_DAY + 630);

    // Multi-track geometry automatically allocates 2 sub-lanes on "work"
    const instances = expandEventsInWindow(
      state.events,
      new Set(["work", "personal"]),
      todayIdx * MINUTES_PER_DAY,
      (todayIdx + 1) * MINUTES_PER_DAY,
    );
    const geom = computeMultiTrackGeometry(state.tracks, instances);
    expect(geom.trackRows[0]?.laneCount).toBe(2);

    // Blade split fixed-b at 11:15 (675) -> splits into [10:30..11:15] and [11:15..12:00]
    state = applyCalendarAction(state, {
      type: "BLADE_SPLIT_EVENT",
      eventId: "fixed-b",
      cutMin: todayIdx * MINUTES_PER_DAY + 675,
      secondId: "fixed-b-2",
    });
    expect(state.events).toHaveLength(3);
    expect(state.events.find((e) => e.id === "fixed-b")?.endMin).toBe(
      todayIdx * MINUTES_PER_DAY + 675,
    );
    expect(state.events.find((e) => e.id === "fixed-b-2")?.startMin).toBe(
      todayIdx * MINUTES_PER_DAY + 675,
    );

    // Undo restores pre-blade state cleanly
    state = applyCalendarAction(state, { type: "UNDO" });
    expect(state.events).toHaveLength(2);
  });

  it("round-trips RFC 5545 .ics export and import with RRULE, LOCATION, ATTENDEE, and VALUE=DATE", () => {
    const day = daysFromCivil(2026, 12, 10);
    const tracks = [{ id: "work", name: "Lavoro", color: "#3b82f6", visible: true, sortOrder: 0 }];
    const ics = serializeCalendarToIcs(tracks, [
      {
        id: "ev-1",
        uid: "ev-1@test.local",
        trackId: "work",
        title: "Standup Ricorrente",
        startMin: day * MINUTES_PER_DAY + 570,
        endMin: day * MINUTES_PER_DAY + 600,
        isAllDay: false,
        location: "Google Meet",
        description: "Note, con virgola; e a capo",
        recurrence: "WEEKLY",
        attendees: ["alice@example.com"],
      },
      {
        id: "ev-allday",
        uid: "ev-allday@test.local",
        trackId: "work",
        title: "Ferie Invernali",
        startMin: day * MINUTES_PER_DAY,
        endMin: (day + 2) * MINUTES_PER_DAY,
        isAllDay: true,
        location: "",
        description: "",
        recurrence: "NONE",
        attendees: [],
      },
    ]);

    const parsed = parseCalendarIcs(ics, "work", tracks);
    expect(parsed.events).toHaveLength(2);
    expect(parsed.events[0]?.recurrence).toBe("WEEKLY");
    expect(parsed.events[0]?.location).toBe("Google Meet");
    expect(parsed.events[0]?.attendees).toEqual(["alice@example.com"]);
    expect(parsed.events[1]?.isAllDay).toBe(true);
    expect((parsed.events[1]?.endMin ?? 0) - (parsed.events[1]?.startMin ?? 0)).toBe(
      2 * MINUTES_PER_DAY,
    );
  });

  it("snaps magnetically to nearby clip edges before falling back to grid steps", () => {
    const edgeSnap = snapTimelineMinute(604, true, 15, [607, 720], 6);
    expect(edgeSnap).toEqual({ minute: 607, snappedEdgeMin: 607 });

    const gridSnap = snapTimelineMinute(613, true, 15, [720], 6);
    expect(gridSnap).toEqual({ minute: 615, snappedEdgeMin: null });
  });
});
