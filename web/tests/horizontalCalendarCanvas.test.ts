import { describe, expect, it } from "vitest";
import {
  canvasXToMinute,
  hitTestHorizontalCalendarCanvas,
  minuteToCanvasX,
  renderHorizontalCalendarCanvas,
} from "../src/adapters/canvas/HorizontalCalendarCanvas";
import { expandEventsInWindow } from "../src/domain/calendarModel";
import { createCalendarSession } from "../src/domain/calendarSession";
import {
  civilDateTimeToMin,
  daysFromCivil,
  MINUTES_PER_DAY,
  MINUTES_PER_WEEK,
} from "../src/domain/civilTime";
import { computeMultiTrackGeometry } from "../src/domain/trackLayout";

interface DrawnCanvasText {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

function createRecordingCanvas(
  cssWidth: number,
  cssHeight: number,
): {
  readonly canvas: HTMLCanvasElement;
  readonly drawnTexts: DrawnCanvasText[];
} {
  const drawnTexts: DrawnCanvasText[] = [];
  let currentFont = "";
  const charAdvance = (): number => (currentFont.includes("Mono") ? 6.5 : 6.1);
  const mockCtx = {
    get font(): string {
      return currentFont;
    },
    set font(v: string) {
      currentFont = v;
    },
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
    measureText: (t: string) => ({ width: t.length * charAdvance() }),
    fillText: (text: string, x: number, y: number) => {
      drawnTexts.push({ text, x, y, width: text.length * charAdvance() });
    },
  };
  const canvas = {
    width: cssWidth,
    height: cssHeight,
    getContext: () => mockCtx,
  } as unknown as HTMLCanvasElement;
  return { canvas, drawnTexts };
}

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

    // Event ending exactly at viewportStartMin (00:00 exclusive) does NOT hijack clicks at x = 0
    const midnightGeom = computeMultiTrackGeometry(tracks, [
      {
        instanceId: "prev-allday",
        masterEventId: "prev-allday",
        uid: "prev@local",
        trackId: "work",
        title: "Ieri",
        startMin: winStart - MINUTES_PER_DAY,
        endMin: winStart,
        isAllDay: true,
        location: "",
        description: "",
        recurrence: "NONE",
        attendees: [],
        isRecurringOccurrence: false,
        sourceReadonly: false,
      },
    ]);
    const midnightHit = hitTestHorizontalCalendarCanvas(
      1,
      midnightGeom.allDayTopY + 12,
      cssWidth,
      winStart,
      winSpan,
      0,
      midnightGeom,
    );
    expect(midnightHit.kind).toBe("EMPTY_ALL_DAY");
  });

  it("renders internal typography (never hollow cards or right-edge external callouts) for 1.5h+ clips in Giorno (1-day) view at 1280x800", () => {
    const thuDay = daysFromCivil(2026, 12, 10);
    const winStart = thuDay * MINUTES_PER_DAY;
    const winSpan = MINUTES_PER_DAY;
    const session = createCalendarSession({
      todayDayIndex: thuDay,
      nowEpochMin: civilDateTimeToMin(2026, 12, 10, 22, 27),
      viewportStartMin: winStart,
      viewportSpanMin: winSpan,
    });
    const visibleTrackIds = new Set(session.tracks.filter((t) => t.visible).map((t) => t.id));
    const instances = expandEventsInWindow(
      session.events,
      visibleTrackIds,
      winStart,
      winStart + winSpan,
    );
    const geom = computeMultiTrackGeometry(session.tracks, instances);

    // Check both Inspector-closed (1044px) and Inspector-open (712px) canvas widths at 1280x800
    for (const cssWidth of [1044, 712]) {
      const { canvas, drawnTexts } = createRecordingCanvas(cssWidth, 640);
      renderHorizontalCalendarCanvas(canvas, {
        cssWidth,
        cssHeight: 640,
        devicePixelRatio: 1,
        viewportStartMin: winStart,
        viewportSpanMin: winSpan,
        scrollTopPx: 0,
        todayDayIndex: thuDay,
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

      const pinnedBottomY = geom.allDayTopY + geom.allDayHeightPx;
      const trackTexts = drawnTexts.filter((d) => d.y > pinnedBottomY);

      const allTimedClips = geom.trackRows.flatMap((r) => r.clips);
      for (const id of ["ev-thu-design", "ev-thu-call", "ev-thu-dinner"]) {
        const clip = allTimedClips.find((c) => c.instance.masterEventId === id);
        if (clip === undefined) {
          throw new Error(`missing positioned Thursday clip ${id}`);
        }
        const x1 = minuteToCanvasX(clip.instance.startMin, cssWidth, winStart, winSpan);
        const x2 = minuteToCanvasX(clip.instance.endMin, cssWidth, winStart, winSpan);

        const rowTexts = trackTexts.filter(
          (d) => d.y >= clip.topY && d.y <= clip.topY + clip.heightPx,
        );
        // Every day-view clip MUST draw both title and timecode strictly inside [x1, x2] and ZERO text outside [x1, x2]
        expect(rowTexts).toHaveLength(2);
        for (const t of rowTexts) {
          expect(t.x).toBeGreaterThan(x1);
          expect(t.x + t.width).toBeLessThanOrEqual(x2);
        }
      }

      if (cssWidth === 1044) {
        // 2h clip 20:00-22:00 at 1044px (width 85.5px) renders full un-truncated "20:00–22:00" inside the card
        expect(trackTexts.some((d) => d.text === "20:00–22:00")).toBe(true);
        // 1.5h clip 15:00-16:30 at 1044px (width 63.75px) renders clean "15:00" without mutilated "15:00–..."
        expect(trackTexts.some((d) => d.text === "15:00")).toBe(true);
        expect(trackTexts.some((d) => d.text.startsWith("15:00–") && d.text.endsWith("..."))).toBe(
          false,
        );
      }
    }
  });

  it("prevents wide clips partially panned off the left edge from popping lateral callouts while keeping anti-collision callouts on narrow weekly pills", () => {
    const day = daysFromCivil(2026, 12, 10);
    const tracks = [{ id: "work", name: "Lavoro", color: "#4C8BF5", visible: true, sortOrder: 0 }];

    // 1) Wide 2h clip in Giorno view panned so only the last 25 minutes (18px) stick in from x=0
    const panStart = day * MINUTES_PER_DAY + 8 * 60 + 35; // 08:35
    const panInstances = expandEventsInWindow(
      [
        {
          id: "pan-clip",
          uid: "pan-clip@local",
          trackId: "work",
          title: "Workshop Mattutino",
          startMin: day * MINUTES_PER_DAY + 7 * 60, // 07:00
          endMin: day * MINUTES_PER_DAY + 9 * 60, // 09:00 (only 25m visible!)
          isAllDay: false,
          location: "",
          description: "",
          recurrence: "NONE",
          attendees: [],
        },
      ],
      new Set(["work"]),
      panStart,
      panStart + MINUTES_PER_DAY,
    );
    const panGeom = computeMultiTrackGeometry(tracks, panInstances);
    const panRec = createRecordingCanvas(1044, 400);
    renderHorizontalCalendarCanvas(panRec.canvas, {
      cssWidth: 1044,
      cssHeight: 400,
      devicePixelRatio: 1,
      viewportStartMin: panStart,
      viewportSpanMin: MINUTES_PER_DAY,
      scrollTopPx: 0,
      todayDayIndex: day,
      nowEpochMin: panStart + 120,
      activeTool: "SELECT",
      searchQuery: "",
      selectedEventId: null,
      hoveredInstanceId: null,
      skimmerMin: null,
      activeSnapEdgeMin: null,
      bladePreview: null,
      draftPreview: null,
      liveHUDLabel: null,
      geometry: panGeom,
    });
    const panPinnedY = panGeom.allDayTopY + panGeom.allDayHeightPx;
    expect(panRec.drawnTexts.filter((d) => d.y > panPinnedY)).toHaveLength(0);

    // 2) Narrow pills in Settimana (7-day) view DO activate anti-collision external lateral callouts
    const weekStart = daysFromCivil(2026, 12, 7) * MINUTES_PER_DAY;
    const weekInstances = expandEventsInWindow(
      [
        {
          id: "wk-1",
          uid: "wk-1@local",
          trackId: "work",
          title: "Standup Lunedi",
          startMin: weekStart + 9 * 60,
          endMin: weekStart + 10 * 60,
          isAllDay: false,
          location: "",
          description: "",
          recurrence: "NONE",
          attendees: [],
        },
      ],
      new Set(["work"]),
      weekStart,
      weekStart + MINUTES_PER_WEEK,
    );
    const weekGeom = computeMultiTrackGeometry(tracks, weekInstances);
    const weekRec = createRecordingCanvas(1044, 400);
    renderHorizontalCalendarCanvas(weekRec.canvas, {
      cssWidth: 1044,
      cssHeight: 400,
      devicePixelRatio: 1,
      viewportStartMin: weekStart,
      viewportSpanMin: MINUTES_PER_WEEK,
      scrollTopPx: 0,
      todayDayIndex: day,
      nowEpochMin: weekStart + 3 * MINUTES_PER_DAY + 600,
      activeTool: "SELECT",
      searchQuery: "",
      selectedEventId: null,
      hoveredInstanceId: null,
      skimmerMin: null,
      activeSnapEdgeMin: null,
      bladePreview: null,
      draftPreview: null,
      liveHUDLabel: null,
      geometry: weekGeom,
    });
    const weekPinnedY = weekGeom.allDayTopY + weekGeom.allDayHeightPx;
    const pillX2 = minuteToCanvasX(weekStart + 10 * 60, 1044, weekStart, MINUTES_PER_WEEK);
    const calloutTexts = weekRec.drawnTexts.filter((d) => d.y > weekPinnedY && d.x > pillX2);
    expect(calloutTexts.some((d) => d.text.includes("Standup"))).toBe(true);
    expect(calloutTexts.some((d) => d.text === "09:00–10:00")).toBe(true);

    // 3) Narrow 32px pill near the right canvas edge (external space 22px < internal capacity + 20px) stays internal
    const edgeStart = day * MINUTES_PER_DAY;
    const edgeInstances = expandEventsInWindow(
      [
        {
          id: "edge-pill",
          uid: "edge-pill@local",
          trackId: "work",
          title: "Chiusura Serale",
          startMin: edgeStart + 22 * 60 + 40, // 22:40 -> x1 = 986px
          endMin: edgeStart + 23 * 60 + 25, // 23:25 (45m -> ~31px wide, only ~25px left to right edge)
          isAllDay: false,
          location: "",
          description: "",
          recurrence: "NONE",
          attendees: [],
        },
      ],
      new Set(["work"]),
      edgeStart,
      edgeStart + MINUTES_PER_DAY,
    );
    const edgeGeom = computeMultiTrackGeometry(tracks, edgeInstances);
    const edgeRec = createRecordingCanvas(1044, 400);
    renderHorizontalCalendarCanvas(edgeRec.canvas, {
      cssWidth: 1044,
      cssHeight: 400,
      devicePixelRatio: 1,
      viewportStartMin: edgeStart,
      viewportSpanMin: MINUTES_PER_DAY,
      scrollTopPx: 0,
      todayDayIndex: day,
      nowEpochMin: edgeStart + 600,
      activeTool: "SELECT",
      searchQuery: "",
      selectedEventId: null,
      hoveredInstanceId: null,
      skimmerMin: null,
      activeSnapEdgeMin: null,
      bladePreview: null,
      draftPreview: null,
      liveHUDLabel: null,
      geometry: edgeGeom,
    });
    const edgePinnedY = edgeGeom.allDayTopY + edgeGeom.allDayHeightPx;
    const edgeX2 = minuteToCanvasX(edgeStart + 23 * 60 + 25, 1044, edgeStart, MINUTES_PER_DAY);
    const edgeTrackTexts = edgeRec.drawnTexts.filter((d) => d.y > edgePinnedY);
    expect(edgeTrackTexts.length).toBeGreaterThanOrEqual(1);
    expect(edgeTrackTexts.every((d) => d.x + d.width <= edgeX2)).toBe(true);
  });

  it("renders collision-free left-side lateral callouts for Sunday evening, same-day morning, 3g right-edge, and 23:15-23:45 sub-hour pills", () => {
    const monDay = daysFromCivil(2026, 12, 7);
    const sunDay = daysFromCivil(2026, 12, 13);
    const weekStart = monDay * MINUTES_PER_DAY;
    const tracks = [{ id: "work", name: "Lavoro", color: "#4C8BF5", visible: true, sortOrder: 0 }];

    // 1) Settimana view with two non-overlapping Monday meetings (09:30-10:30 & 14:00-15:00) + Sunday evening (19:00-20:30)
    const weekInstances = expandEventsInWindow(
      [
        {
          id: "mon-am",
          uid: "mon-am@local",
          trackId: "work",
          title: "Standup Mattina",
          startMin: weekStart + 9 * 60 + 30,
          endMin: weekStart + 10 * 60 + 30,
          isAllDay: false,
          location: "",
          description: "",
          recurrence: "NONE",
          attendees: [],
        },
        {
          id: "mon-pm",
          uid: "mon-pm@local",
          trackId: "work",
          title: "Review Pomeriggio",
          startMin: weekStart + 14 * 60,
          endMin: weekStart + 15 * 60,
          isAllDay: false,
          location: "",
          description: "",
          recurrence: "NONE",
          attendees: [],
        },
        {
          id: "sun-eve",
          uid: "sun-eve@local",
          trackId: "work",
          title: "Pianificazione Domenica",
          startMin: sunDay * MINUTES_PER_DAY + 19 * 60,
          endMin: sunDay * MINUTES_PER_DAY + 20 * 60 + 30,
          isAllDay: false,
          location: "",
          description: "",
          recurrence: "NONE",
          attendees: [],
        },
      ],
      new Set(["work"]),
      weekStart,
      weekStart + MINUTES_PER_WEEK,
    );
    const weekGeom = computeMultiTrackGeometry(tracks, weekInstances);
    const weekRec = createRecordingCanvas(1044, 400);
    renderHorizontalCalendarCanvas(weekRec.canvas, {
      cssWidth: 1044,
      cssHeight: 400,
      devicePixelRatio: 1,
      viewportStartMin: weekStart,
      viewportSpanMin: MINUTES_PER_WEEK,
      scrollTopPx: 0,
      todayDayIndex: monDay + 3,
      nowEpochMin: weekStart + 3 * MINUTES_PER_DAY + 600,
      activeTool: "SELECT",
      searchQuery: "",
      selectedEventId: null,
      hoveredInstanceId: null,
      skimmerMin: null,
      activeSnapEdgeMin: null,
      bladePreview: null,
      draftPreview: null,
      liveHUDLabel: null,
      geometry: weekGeom,
    });

    const pinnedY = weekGeom.allDayTopY + weekGeom.allDayHeightPx;
    const laneTexts = weekRec.drawnTexts.filter((d) => d.y > pinnedY);
    const monAmX1 = minuteToCanvasX(weekStart + 9 * 60 + 30, 1044, weekStart, MINUTES_PER_WEEK);
    const monPmX2 = minuteToCanvasX(weekStart + 15 * 60, 1044, weekStart, MINUTES_PER_WEEK);
    const sunEveX1 = minuteToCanvasX(
      sunDay * MINUTES_PER_DAY + 19 * 60,
      1044,
      weekStart,
      MINUTES_PER_WEEK,
    );

    // Monday 09:30-10:30 uses left-side callout (clipped cleanly within 51px left margin); Monday 14:00-15:00 uses right-side callout; Sunday 19:00-20:30 uses left-side callout
    expect(laneTexts.some((d) => d.text.startsWith("Stan") && d.x + d.width <= monAmX1)).toBe(true);
    expect(laneTexts.some((d) => d.text === "09:30" && d.x + d.width <= monAmX1)).toBe(true);
    expect(laneTexts.some((d) => d.text.startsWith("Review") && d.x >= monPmX2)).toBe(true);
    expect(
      laneTexts.some((d) => d.text.includes("Pianificazione") && d.x + d.width <= sunEveX1),
    ).toBe(true);
    expect(laneTexts.some((d) => d.text === "19:00–20:30" && d.x + d.width <= sunEveX1)).toBe(true);
    // Zero bare "..." labels anywhere on the canvas
    expect(weekRec.drawnTexts.some((d) => d.text === "...")).toBe(false);

    // 2) Sub-hour 23:15-23:45 pill in Giorno view with Inspector open (712px) renders full left-side callout
    const dayStart = monDay * MINUTES_PER_DAY;
    const subHourGeom = computeMultiTrackGeometry(
      tracks,
      expandEventsInWindow(
        [
          {
            id: "late-30m",
            uid: "late-30m@local",
            trackId: "work",
            title: "Sync Notturno",
            startMin: dayStart + 23 * 60 + 15,
            endMin: dayStart + 23 * 60 + 45,
            isAllDay: false,
            location: "",
            description: "",
            recurrence: "NONE",
            attendees: [],
          },
        ],
        new Set(["work"]),
        dayStart,
        dayStart + MINUTES_PER_DAY,
      ),
    );
    const subHourRec = createRecordingCanvas(712, 400);
    renderHorizontalCalendarCanvas(subHourRec.canvas, {
      cssWidth: 712,
      cssHeight: 400,
      devicePixelRatio: 1,
      viewportStartMin: dayStart,
      viewportSpanMin: MINUTES_PER_DAY,
      scrollTopPx: 0,
      todayDayIndex: monDay,
      nowEpochMin: dayStart + 600,
      activeTool: "SELECT",
      searchQuery: "",
      selectedEventId: null,
      hoveredInstanceId: null,
      skimmerMin: null,
      activeSnapEdgeMin: null,
      bladePreview: null,
      draftPreview: null,
      liveHUDLabel: null,
      geometry: subHourGeom,
    });
    const subTexts = subHourRec.drawnTexts.filter(
      (d) => d.y > subHourGeom.allDayTopY + subHourGeom.allDayHeightPx,
    );
    expect(subTexts.some((d) => d.text === "Sync Notturno")).toBe(true);
    expect(subTexts.some((d) => d.text === "23:15–23:45")).toBe(true);
  });
});
