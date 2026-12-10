import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TRACK_PALETTES } from "../src/adapters/canvas/canvasTheme";
import { renderHorizontalCalendarCanvas } from "../src/adapters/canvas/HorizontalCalendarCanvas";
import { App } from "../src/app/App";
import { buildCommandEntries } from "../src/app/components/commandPaletteEntries";
import { computeMoveClipUpdate, computeTrimUpdate } from "../src/app/hooks/timelineInteractionMath";
import {
  resolveActiveDragMove,
  resolveWheelViewportAction,
} from "../src/app/hooks/timelinePointerMove";
import {
  resolveDoubleClickCreate,
  resolveMainCanvasPointerDown,
} from "../src/app/hooks/timelinePointerTransitions";
import { shouldPersistCalendarAction } from "../src/app/hooks/useCalendarBackendSync";
import {
  computeFocusedEventViewportStartMin,
  computePeriodStepDeltaMin,
  parseFlexibleDateQuery,
} from "../src/app/nleUiUtils";
import { expandEventsInWindow } from "../src/domain/calendarModel";
import { applyCalendarAction, createCalendarSession } from "../src/domain/calendarSession";
import {
  civilDateTimeToMin,
  daysFromCivil,
  MINUTES_PER_DAY,
  MINUTES_PER_WEEK,
} from "../src/domain/civilTime";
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

    // Zero unstyled native OS-dependent select / date / time / range / checkbox / email inputs
    expect(html).not.toContain("<select");
    expect(html).not.toContain('type="date"');
    expect(html).not.toContain('type="time"');
    expect(html).not.toContain('type="range"');
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain('type="email"');

    // Custom NLE switch, custom zoom slider, attendee chips, hidden tracks tray, and tabular-nums discipline present
    expect(html).toContain('role="switch"');
    expect(html).toContain('role="slider"');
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

    // Pure vertical cross-track drag (deltaX = 0, deltaY = 70px) engages immediately
    const verticalMove = resolveActiveDragMove({
      active: {
        kind: "MOVE_CLIP",
        eventId: "ev-1",
        isAllDay: false,
        durationMin: 60,
        grabOffsetMin: 0,
        startClientX: 250,
        startClientY: 100,
        hasMoved: false,
      },
      clientX: 250,
      clientY: 170,
      contentY: (secondRow?.topY ?? 120) + 12,
      rawMin: 600,
      canvasWidth: 1000,
      viewportSpanMin: 1440,
      snapEnabled: true,
      step: 15,
      thresholdMin: 5,
      snapEdges: () => [],
      geometry: geom,
    });
    expect(verticalMove.kind).toBe("DISPATCH_LIVE");
    if (
      verticalMove.kind === "DISPATCH_LIVE" &&
      verticalMove.action.type === "LIVE_MOVE_OR_TRIM_EVENT"
    ) {
      expect(verticalMove.action.trackId).toBe(secondRow?.track.id);
      expect(verticalMove.action.startMin).toBe(600);
      expect(verticalMove.action.endMin).toBe(660);
    }
  });

  it("resets undo coalescing across UNDO/REDO/CAPTURE_UNDO_CHECKPOINT and persists track visibility toggles", () => {
    expect(
      shouldPersistCalendarAction({ type: "TOGGLE_TRACK_VISIBILITY", trackId: "cal-work" }),
    ).toBe(true);

    const today = daysFromCivil(2026, 12, 10);
    let session = createCalendarSession({
      todayDayIndex: today,
      nowEpochMin: today * MINUTES_PER_DAY + 600,
    });
    const evId = session.events[2]?.id ?? "ev-mon-standup";

    // First coalesced keystroke pushes undo entry
    session = applyCalendarAction(session, {
      type: "UPDATE_EVENT",
      eventId: evId,
      coalesceKey: `title:${evId}`,
      patch: { title: "Edit 1" },
    });
    expect(session.canUndo).toBe(true);

    // Undo reverts back to initial snapshot (canUndo becomes false)
    session = applyCalendarAction(session, { type: "UNDO" });
    expect(session.canUndo).toBe(false);
    expect(session.canRedo).toBe(true);

    // Subsequent edit with the SAME coalesceKey MUST push a new undo entry and clear redo!
    session = applyCalendarAction(session, {
      type: "UPDATE_EVENT",
      eventId: evId,
      coalesceKey: `title:${evId}`,
      patch: { title: "Edit 2" },
    });
    expect(session.canUndo).toBe(true);
    expect(session.canRedo).toBe(false);
  });

  it("trims and splits future recurring occurrences relative to master series coordinates", () => {
    const today = daysFromCivil(2026, 12, 10);
    const session = createCalendarSession({
      todayDayIndex: today,
      nowEpochMin: today * MINUTES_PER_DAY + 600,
    });
    const weeklyMaster = session.events.find((e) => e.recurrence === "WEEKLY");
    if (weeklyMaster === undefined) {
      throw new Error("expected seeded weekly recurring event");
    }

    // View next week's occurrence (+10080 min)
    const nextWeekStart = session.viewportStartMin + MINUTES_PER_WEEK;
    const nextWeekSession = applyCalendarAction(session, {
      type: "SET_VIEWPORT",
      viewportStartMin: nextWeekStart,
      viewportSpanMin: MINUTES_PER_DAY,
    });
    const expanded = expandEventsInWindow(
      nextWeekSession.events,
      new Set(nextWeekSession.tracks.map((t) => t.id)),
      weeklyMaster.startMin + MINUTES_PER_WEEK - 60,
      weeklyMaster.endMin + MINUTES_PER_WEEK + 60,
    );
    const geom = computeMultiTrackGeometry(nextWeekSession.tracks, expanded);
    const nextWeekClip = geom.trackRows
      .flatMap((r) => r.clips)
      .find(
        (c) => c.instance.masterEventId === weeklyMaster.id && c.instance.isRecurringOccurrence,
      );
    if (nextWeekClip === undefined) {
      throw new Error("expected future recurring clip");
    }

    // Start TRIM_END on next week's occurrence and trim +30m
    const down = resolveMainCanvasPointerDown({
      button: 0,
      clientX: 400,
      clientY: 150,
      offsetX: 400,
      canvasWidth: 1000,
      state: nextWeekSession,
      hit: { kind: "CLIP_TRIM_END", clip: nextWeekClip },
    });
    expect(down.kind).toBe("START_INTERACTION");
    if (down.kind === "START_INTERACTION") {
      const trimOut = resolveActiveDragMove({
        active: down.interaction,
        clientX: 450,
        clientY: 150,
        contentY: 150,
        rawMin: nextWeekClip.instance.endMin + 30,
        canvasWidth: 1000,
        viewportSpanMin: MINUTES_PER_DAY,
        snapEnabled: true,
        step: 15,
        thresholdMin: 5,
        snapEdges: () => [],
        geometry: geom,
      });
      expect(trimOut.kind).toBe("DISPATCH_LIVE");
      if (trimOut.kind === "DISPATCH_LIVE" && trimOut.action.type === "LIVE_MOVE_OR_TRIM_EVENT") {
        expect(trimOut.action.startMin).toBe(weeklyMaster.startMin);
        expect(trimOut.action.endMin).toBe(weeklyMaster.endMin + 30);
      }
    }
  });

  it("renders collision-free Tier 1 headers, OGGI pill, and Tier 2 day numbers in Mese (30d) zoom", () => {
    // Tuesday 2026-12-08 right after Monday 2026-12-07 to test OGGI reservation against Monday label
    const tuesdayToday = daysFromCivil(2026, 12, 8);
    const session = createCalendarSession({
      todayDayIndex: tuesdayToday,
      nowEpochMin: tuesdayToday * MINUTES_PER_DAY + 600,
      viewportStartMin: daysFromCivil(2026, 12, 1) * MINUTES_PER_DAY,
      viewportSpanMin: 30 * MINUTES_PER_DAY,
    });
    const geom = computeMultiTrackGeometry(session.tracks, []);

    const drawnTexts: { text: string; x: number; y: number; width: number }[] = [];
    const mockCtx = {
      font: "",
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      lineCap: "butt",
      lineJoin: "miter",
      globalAlpha: 1,
      save: () => {},
      restore: () => {},
      scale: () => {},
      beginPath: () => {},
      closePath: () => {},
      rect: () => {},
      roundRect: () => {},
      clip: () => {},
      fill: () => {},
      stroke: () => {},
      fillRect: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      setLineDash: () => {},
      measureText: (t: string) => ({ width: t.length * 6.4 }),
      fillText: (text: string, x: number, y: number) => {
        drawnTexts.push({ text, x, y, width: text.length * 6.4 });
      },
    };
    const fakeCanvas = {
      width: 712,
      height: 600,
      getContext: () => mockCtx,
    } as unknown as HTMLCanvasElement;

    renderHorizontalCalendarCanvas(fakeCanvas, {
      cssWidth: 712, // Narrow 1280px screen with Inspector open!
      cssHeight: 600,
      devicePixelRatio: 1,
      viewportStartMin: session.viewportStartMin,
      viewportSpanMin: session.viewportSpanMin,
      scrollTopPx: 0,
      todayDayIndex: session.todayDayIndex,
      nowEpochMin: session.nowEpochMin,
      activeTool: "SELECT",
      searchQuery: "",
      selectedEventId: null,
      hoveredInstanceId: null,
      skimmerMin: null,
      activeSnapEdgeMin: null,
      bladePreview: null,
      draftPreview: null,
      liveHUDLabel: null,
      geometry: geom,
    });

    const tier1Labels = drawnTexts.filter((d) => d.y < 24);
    const tier2Labels = drawnTexts.filter((d) => d.y >= 25 && d.y <= 48);

    expect(tier1Labels.length).toBeGreaterThanOrEqual(4);
    expect(tier1Labels.some((d) => d.text.startsWith("OGGI"))).toBe(true);
    expect(tier2Labels.length).toBeGreaterThanOrEqual(20);

    // Mathematical non-overlap check within each ruler tier
    for (const tier of [tier1Labels, tier2Labels]) {
      const sorted = [...tier].sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        const cur = sorted[i];
        if (prev !== undefined && cur !== undefined) {
          expect(cur.x).toBeGreaterThanOrEqual(prev.x + prev.width - 0.1);
        }
      }
    }
  });

  it("renders full Settimana range headers and compact .ics capsule in TopHeaderBar", () => {
    const decThu = daysFromCivil(2026, 12, 10);
    const decSession = createCalendarSession({
      todayDayIndex: decThu,
      nowEpochMin: decThu * MINUTES_PER_DAY + 600,
    });
    const decHtml = renderToStaticMarkup(<App initialState={decSession} />);
    expect(decHtml).toContain("Dicembre 2026  •  Lun 7 – Dom 13 Dic");
    expect(decHtml).toContain('aria-label="Importa ed esporta calendario .ics"');
    expect(decHtml).toContain("Importa .ics");
    expect(decHtml).toContain("Esporta .ics");

    const sepWed = daysFromCivil(2026, 9, 16);
    const sepSession = createCalendarSession({
      todayDayIndex: sepWed,
      nowEpochMin: sepWed * MINUTES_PER_DAY + 600,
    });
    const sepHtml = renderToStaticMarkup(<App initialState={sepSession} />);
    expect(sepHtml).toContain("Settembre 2026  •  Lun 14 – Dom 20 Set");
  });

  it("steps calendar periods by exact whole days/weeks and aligns focused single-day events to midnight in Giorno view", () => {
    expect(computePeriodStepDeltaMin(6 * 60)).toBe(6 * 60);
    expect(computePeriodStepDeltaMin(MINUTES_PER_DAY)).toBe(MINUTES_PER_DAY);
    expect(computePeriodStepDeltaMin(3 * MINUTES_PER_DAY)).toBe(3 * MINUTES_PER_DAY);
    expect(computePeriodStepDeltaMin(MINUTES_PER_WEEK)).toBe(MINUTES_PER_WEEK);
    expect(computePeriodStepDeltaMin(14 * MINUTES_PER_DAY)).toBe(14 * MINUTES_PER_DAY);
    expect(computePeriodStepDeltaMin(30 * MINUTES_PER_DAY)).toBe(30 * MINUTES_PER_DAY);

    const monDay = daysFromCivil(2026, 12, 7);
    const wedDay = daysFromCivil(2026, 12, 9);
    const wedEvent = {
      startMin: wedDay * MINUTES_PER_DAY + 10 * 60,
      endMin: wedDay * MINUTES_PER_DAY + 11 * 60,
    };

    // Giorno (1d) view snaps single-day event focus to 00:00 of Wednesday
    expect(computeFocusedEventViewportStartMin(wedEvent, MINUTES_PER_DAY)).toBe(
      wedDay * MINUTES_PER_DAY,
    );
    // Settimana (7d) view snaps event focus to Monday 00:00 of that week
    expect(computeFocusedEventViewportStartMin(wedEvent, MINUTES_PER_WEEK)).toBe(
      monDay * MINUTES_PER_DAY,
    );
    // 3g view snaps to a clean midnight boundary
    expect(
      computeFocusedEventViewportStartMin(wedEvent, 3 * MINUTES_PER_DAY) % MINUTES_PER_DAY,
    ).toBe(0);
  });
});
