import { describe, expect, it } from "vitest";
import {
  DEFAULT_IMPORTED_FIRST_FRAME,
  parseICSFeed,
  parseRFC5545DurationMin,
  unescapeICSText,
  unfoldICSLines,
} from "../src/domain/icsParser";

describe("RFC 5545 Zero-Dependency Read-Only .ics Parser", () => {
  it("unfolds CRLF and LF multi-line continuations with SPACE and HTAB per RFC 5545 §3.1", () => {
    const raw =
      "BEGIN:VCALENDAR\r\n" +
      "SUMMARY:Architecture\r\n" +
      "  Review &\r\n" +
      "\tSign-Off\n" +
      "DESCRIPTION:First line\n" +
      " continued cleanly\r\n" +
      "END:VCALENDAR";

    const lines = unfoldICSLines(raw);
    expect(lines).toEqual([
      "BEGIN:VCALENDAR",
      "SUMMARY:Architecture Review &Sign-Off",
      "DESCRIPTION:First linecontinued cleanly",
      "END:VCALENDAR",
    ]);
  });

  it("unescapes RFC 5545 TEXT escape sequences accurately", () => {
    expect(unescapeICSText("Room A\\, Floor 2\\; Wing B\\nBring notes\\\\pen")).toBe(
      "Room A, Floor 2; Wing B\nBring notes\\pen",
    );
  });

  it("parses ISO/RFC 5545 DURATION strings into integer minutes", () => {
    expect(parseRFC5545DurationMin("PT1H30M")).toBe(90);
    expect(parseRFC5545DurationMin("PT45M")).toBe(45);
    expect(parseRFC5545DurationMin("P1D")).toBe(1440);
    expect(parseRFC5545DurationMin("PT90S")).toBe(2);
    expect(parseRFC5545DurationMin("INVALID")).toBeUndefined();
    expect(parseRFC5545DurationMin("P999999999999999999999999999W")).toBeUndefined();
  });

  it("handles 2000 duplicate UID components in linear O(N) time without O(N^2) slowdown", () => {
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0"];
    for (let i = 0; i < 2000; i += 1) {
      lines.push("BEGIN:VTODO", "UID:dup-uid", "SUMMARY:Item", "DURATION:PT15M", "END:VTODO");
    }
    lines.push("END:VCALENDAR");

    const t0 = performance.now();
    const parsed = parseICSFeed(lines.join("\r\n"));
    const elapsedMs = performance.now() - t0;

    expect(parsed.mediaPoolItems).toHaveLength(2000);
    expect(parsed.mediaPoolItems[0]?.id).toBe("todo-dup-uid");
    expect(parsed.mediaPoolItems[1999]?.id).toBe("todo-dup-uid-2000");
    expect(elapsedMs).toBeLessThan(250);
  });

  it("classifies VALUE=DATE, TRANSPARENT, and external-attendee VEVENTs and derives zero-modal VTODO firstFrame", () => {
    const sampleFeed = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:allday-1",
      "DTSTART;VALUE=DATE:20260316",
      "DTEND;VALUE=DATE:20260317",
      "SUMMARY:Company Release Freeze",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:transparent-focus",
      "DTSTART:20260316T080000Z",
      "DTEND:20260316T090000Z",
      "TRANSP:TRANSPARENT",
      "SUMMARY:Optional Office Hours",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:locked-meeting",
      "DTSTART:20260316T103000Z",
      "DURATION:PT1H15M",
      'ORGANIZER;CN="Team Lead: Core":mailto:lead@example.com',
      "ATTENDEE:mailto:lead@example.com",
      "ATTENDEE:mailto:guest@example.com",
      "SUMMARY:Partner Sync\\, Q1",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:Alarm text must not leak into parent event",
      "TRIGGER:-PT10M",
      "END:VALARM",
      "END:VEVENT",
      "BEGIN:VTODO",
      "UID:todo-with-desc",
      "SUMMARY:Write RLS Migration",
      "DESCRIPTION:\\n  Open 0001_initial_dual_layer_rls.sql  \\nVerify NOBYPASSRLS role",
      "DURATION:PT50M",
      "END:VTODO",
      "BEGIN:VTODO",
      "UID:todo-empty-desc",
      "SUMMARY:Review PR Queue",
      "END:VTODO",
      "END:VCALENDAR",
    ].join("\r\n");

    const parsed = parseICSFeed(sampleFeed);
    expect(parsed.targetDate).toBe("2026-03-16");
    expect(parsed.warnings).toEqual([]);

    expect(parsed.anchors).toHaveLength(3);

    const allDay = parsed.anchors.find((a) => a.id === "allday-1");
    expect(allDay).toMatchObject({
      class: "REFERENCE_HEADER",
      isAllDay: true,
      startMin: 0,
      endMin: 1440,
      title: "Company Release Freeze",
    });

    const transparent = parsed.anchors.find((a) => a.id === "transparent-focus");
    expect(transparent).toMatchObject({
      class: "REFERENCE_HEADER",
      isTransparent: true,
      startMin: 480,
      endMin: 540,
    });

    const locked = parsed.anchors.find((a) => a.id === "locked-meeting");
    expect(locked).toMatchObject({
      class: "HARD_LOCKED_ANCHOR",
      startMin: 630, // 10:30 UTC
      endMin: 705, // +75m = 11:45 UTC
      title: "Partner Sync, Q1",
      description: "",
    });

    expect(parsed.mediaPoolItems).toEqual([
      {
        id: "todo-todo-with-desc",
        parentTaskId: "todo-with-desc",
        title: "Write RLS Migration",
        firstFrame: "Open 0001_initial_dual_layer_rls.sql",
        durationMin: 50,
      },
      {
        id: "todo-todo-empty-desc",
        parentTaskId: "todo-empty-desc",
        title: "Review PR Queue",
        firstFrame: DEFAULT_IMPORTED_FIRST_FRAME,
        durationMin: 30,
      },
    ]);
  });

  it("resolves IANA TZID wall-clock timestamps to UTC minutes and falls back gracefully on unknown TZID", () => {
    const feed = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:ny-morning",
      "DTSTART;TZID=America/New_York:20260512T093000",
      "DTEND;TZID=America/New_York:20260512T103000",
      "SUMMARY:New York Standup (EDT UTC-4)",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:unknown-tz",
      "DTSTART;TZID=Mars/Olympus_Mons:20260512T150000",
      "DTEND;TZID=Mars/Olympus_Mons:20260512T153000",
      "SUMMARY:Fallback UTC Check",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "SUMMARY:Missing UID Event",
      "DTSTART:20260512T120000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const parsed = parseICSFeed(feed, "2026-05-12");
    expect(parsed.targetDate).toBe("2026-05-12");

    // 09:30 EDT (UTC-4) -> 13:30 UTC -> 13 * 60 + 30 = 810
    const nyAnchor = parsed.anchors.find((a) => a.id === "ny-morning");
    expect(nyAnchor?.startMin).toBe(810);
    expect(nyAnchor?.endMin).toBe(870);

    // Unknown TZID safely falls back to UTC 15:00 -> 900
    const fallbackAnchor = parsed.anchors.find((a) => a.id === "unknown-tz");
    expect(fallbackAnchor?.startMin).toBe(900);
    expect(fallbackAnchor?.endMin).toBe(930);

    expect(parsed.warnings.length).toBeGreaterThanOrEqual(2);
  });
});
