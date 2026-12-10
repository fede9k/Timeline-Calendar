import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TRACK_PALETTES } from "../src/adapters/canvas/canvasTheme";
import { App } from "../src/app/App";
import { buildCommandEntries } from "../src/app/components/commandPaletteEntries";
import { computeMoveClipUpdate, computeTrimUpdate } from "../src/app/hooks/timelineInteractionMath";
import { resolveWheelViewportAction } from "../src/app/hooks/timelinePointerMove";
import {
  resolveDoubleClickCreate,
  resolveMainCanvasPointerDown,
} from "../src/app/hooks/timelinePointerTransitions";
import { parseFlexibleDateQuery } from "../src/app/nleUiUtils";
import { applyCalendarAction, createCalendarSession } from "../src/domain/calendarSession";
import { civilDateTimeToMin, daysFromCivil, MINUTES_PER_DAY } from "../src/domain/civilTime";
import { computeMultiTrackGeometry } from "../src/domain/trackLayout";

describe("Obsidian Studio Design System, Custom Controls & Interaction Edge Cases", () => {
  it("renders zero Unicode icon characters and zero raw native date/time/checkbox/select inputs", () => {
    const today = daysFromCivil(2026, 12, 10);
    let session = createCalendarSession({
      todayDayIndex: today,
      nowEpochMin: civilDateTimeToMin(2026, 12, 10, 10, 30),
    });
    // Hide one track and select a timed event with attendees to exercise sidebar tray + inspector
    const hideTrackId = session.tracks[3]?.id ?? "cal-deadlines";
    const timedEv = session.events.find((e) => !e.isAllDay && e.attendees.length > 0);
    session = applyCalendarAction(session, {
      type: "TOGGLE_TRACK_VISIBILITY",
      trackId: hideTrackId,
    });
    session = applyCalendarAction(session, {
      type: "SELECT_EVENT",
      eventId: timedEv?.id ?? null,
    });

    const html = renderToStaticMarkup(<App initialState={session} />);

    // Zero legacy Unicode symbols used as icons
    for (const bannedGlyph of ["◀", "▶", "↶", "↷", "✓", "✕", "✂", "↻"]) {
      expect(html).not.toContain(bannedGlyph);
    }

    // Zero unstyled native OS-dependent select / date / time / checkbox inputs
    expect(html).not.toContain("<select");
    expect(html).not.toContain('type="date"');
    expect(html).not.toContain('type="time"');
    expect(html).not.toContain('type="checkbox"');

    // Custom NLE switch, attendee chips, hidden tracks tray, and tabular-nums discipline present
    expect(html).toContain('role="switch"');
    expect(html).toContain("CALENDARI NASCOSTI (1)");
    expect(html).toContain("nle-chip");
    expect(html).toContain("tabular-nums");
    expect(html).toContain("<svg");
  });

  it("parses flexible date queries for Command Palette and rejects invalid calendar dates", () => {
    expect(parseFlexibleDateQuery("2026-12-25", 2026)).toEqual({ year: 2026, month: 12, day: 25 });
    expect(parseFlexibleDateQuery("25/12/2026", 2026)).toEqual({ year: 2026, month: 12, day: 25 });
    expect(parseFlexibleDateQuery("25-12-2026", 2026)).toEqual({ year: 2026, month: 12, day: 25 });
    expect(parseFlexibleDateQuery("25/12", 2026)).toEqual({ year: 2026, month: 12, day: 25 });

    // Leap year boundary check
    expect(parseFlexibleDateQuery("29/02/2028", 2028)).toEqual({ year: 2028, month: 2, day: 29 });
    expect(parseFlexibleDateQuery("29/02/2026", 2026)).toBeNull();
    expect(parseFlexibleDateQuery("31/04/2026", 2026)).toBeNull();
    expect(parseFlexibleDateQuery("2026-13-01", 2026)).toBeNull();
    expect(parseFlexibleDateQuery("   ", 2026)).toBeNull();
  });

  it("builds Command Palette entries for date jump, event search, and quick creation", () => {
    const today = daysFromCivil(2026, 12, 10);
    const session = createCalendarSession({
      todayDayIndex: today,
      nowEpochMin: civilDateTimeToMin(2026, 12, 10, 10, 30),
    });

    let jumpedDay: number | null = null;
    const dateEntries = buildCommandEntries({
      query: "25/12/2026",
      events: session.events,
      tracks: session.tracks,
      todayDayIndex: today,
      onFocusEvent: () => {},
      onJumpToDayIndex: (d) => {
        jumpedDay = d;
      },
      onJumpToday: () => {},
      onQuickCreateEvent: () => {},
      onCreateTrack: () => {},
      onSelectScalePreset: () => {},
      onSelectTool: () => {},
    });

    expect(dateEntries[0]?.id).toContain("jump-date-");
    dateEntries[0]?.execute();
    expect(jumpedDay).toBe(daysFromCivil(2026, 12, 25));

    const searchEntries = buildCommandEntries({
      query: "Piscina",
      events: session.events,
      tracks: session.tracks,
      todayDayIndex: today,
      onFocusEvent: () => {},
      onJumpToDayIndex: () => {},
      onJumpToday: () => {},
      onQuickCreateEvent: () => {},
      onCreateTrack: () => {},
      onSelectScalePreset: () => {},
      onSelectTool: () => {},
    });
    expect(searchEntries.some((e) => e.title === "Allenamento Piscina")).toBe(true);
    expect(searchEntries.some((e) => e.id === "create-ev-query")).toBe(true);
  });

  it("validates SET_TRACK_COLOR hex format and avoids spurious undo history on invalid or no-op colors", () => {
    const today = daysFromCivil(2026, 12, 10);
    let session = createCalendarSession({
      todayDayIndex: today,
      nowEpochMin: today * MINUTES_PER_DAY + 600,
    });
    const trackId = session.tracks[0]?.id ?? "cal-work";
    const originalColor = session.tracks[0]?.color ?? "#4C8BF5";

    // Invalid hex rejected
    const afterInvalid = applyCalendarAction(session, {
      type: "SET_TRACK_COLOR",
      trackId,
      color: "not-a-hex",
    });
    expect(afterInvalid).toBe(session);
    expect(afterInvalid.canUndo).toBe(false);

    // Same color ignored (case-insensitive)
    const afterNoop = applyCalendarAction(session, {
      type: "SET_TRACK_COLOR",
      trackId,
      color: originalColor.toLowerCase(),
    });
    expect(afterNoop).toBe(session);

    // Valid calibrated Rose hex applied + undoable
    const roseHex = TRACK_PALETTES.find((p) => p.id === "rose")?.rail ?? "#E55381";
    session = applyCalendarAction(session, {
      type: "SET_TRACK_COLOR",
      trackId,
      color: roseHex,
    });
    expect(session.tracks[0]?.color).toBe(roseHex);
    expect(session.canUndo).toBe(true);
  });

  it("enforces minimum duration clamps, cross-track moves, blade all-day protection, and zero-width guards in interaction math", () => {
    const trimStartClamp = computeTrimUpdate("START", 660, false, 700, true, 15, [], 5);
    expect(trimStartClamp.startMin).toBe(645); // Clamped to fixedEnd - 15m
    expect(trimStartClamp.endMin).toBe(660);

    const trimEndAllDayClamp = computeTrimUpdate(
      "END",
      10 * MINUTES_PER_DAY,
      true,
      8 * MINUTES_PER_DAY,
      true,
      15,
      [],
      5,
    );
    expect(trimEndAllDayClamp.endMin).toBe(11 * MINUTES_PER_DAY); // Clamped to >= 1 day

    const today = daysFromCivil(2026, 12, 10);
    const session = createCalendarSession({
      todayDayIndex: today,
      nowEpochMin: today * MINUTES_PER_DAY + 600,
    });
    const geom = computeMultiTrackGeometry(session.tracks, []);
    const secondRow = geom.trackRows[1];
    expect(secondRow).toBeDefined();

    const moved = computeMoveClipUpdate(
      {
        kind: "MOVE_CLIP",
        eventId: "ev-1",
        isAllDay: false,
        durationMin: 60,
        grabOffsetMin: 15,
        startClientX: 100,
        hasMoved: true,
      },
      615,
      (secondRow?.topY ?? 120) + 10,
      true,
      15,
      [],
      5,
      geom,
    );
    expect(moved.startMin).toBe(600);
    expect(moved.endMin).toBe(660);
    expect(moved.trackId).toBe(secondRow?.track.id);

    // Double click in BLADE mode does not create events
    const firstTrack = session.tracks[0];
    if (firstTrack === undefined) {
      throw new Error("expected seeded track");
    }
    const bladeState = applyCalendarAction(session, { type: "SET_TOOL", tool: "BLADE" });
    expect(
      resolveDoubleClickCreate(bladeState, {
        kind: "EMPTY_TRACK",
        track: firstTrack,
        minute: 600,
      }),
    ).toBeNull();

    // Blade click on All-Day clip is safely ignored
    const allDayClip = computeMultiTrackGeometry(session.tracks, [
      {
        instanceId: "ad-1",
        masterEventId: "ad-1",
        uid: "ad-1@local",
        trackId: "cal-work",
        title: "Ferie",
        startMin: today * MINUTES_PER_DAY,
        endMin: (today + 1) * MINUTES_PER_DAY,
        isAllDay: true,
        location: "",
        description: "",
        recurrence: "NONE",
        attendees: [],
        isRecurringOccurrence: false,
        sourceReadonly: false,
      },
    ]).allDayClips[0];
    if (allDayClip === undefined) {
      throw new Error("expected positioned all-day clip");
    }
    expect(
      resolveMainCanvasPointerDown({
        button: 0,
        clientX: 100,
        offsetX: 100,
        canvasWidth: 0, // zero-width guard
        state: bladeState,
        hit: { kind: "CLIP_BODY", clip: allDayClip },
      }),
    ).toEqual({ kind: "NOOP" });

    // Wheel zoom with 0 rectWidth safely clamps anchorRatio
    const zoomAct = resolveWheelViewportAction({
      shiftKey: false,
      deltaX: 0,
      deltaY: -100,
      clientX: 50,
      rectLeft: 50,
      rectWidth: 0,
      canvasWidth: 0,
      viewportSpanMin: 1440,
    });
    expect(zoomAct).toEqual({ type: "ZOOM_AT_RATIO", factor: 0.86, anchorRatio: 0 });
  });
});
