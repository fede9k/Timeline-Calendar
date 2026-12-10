import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "../src/app/App";
import { createCalendarSession } from "../src/domain/calendarSession";
import { civilDateTimeToMin, daysFromCivil } from "../src/domain/civilTime";

describe("Full-Viewport Horizontal Multi-Track NLE Calendar UI", () => {
  it("renders full-screen NLE toolbar, calendar tracks, and zero task-scheduler jargon by default", () => {
    const today = daysFromCivil(2026, 12, 10);
    const initial = createCalendarSession({
      todayDayIndex: today,
      nowEpochMin: civilDateTimeToMin(2026, 12, 10, 10, 30),
    });

    const html = renderToStaticMarkup(<App initialState={initial} />);

    // Core NLE + Google Calendar controls present
    expect(html).toContain("Timeline Calendar");
    expect(html).toContain("Oggi");
    expect(html).toContain("Selezione");
    expect(html).toContain("Lametta");
    expect(html).toContain("Mano");
    expect(html).toContain("CALENDARI / TRACCE");
    expect(html).toContain("Tutto il giorno");
    expect(html).toContain("Lavoro &amp; Riunioni");
    expect(html).toContain("Personale");

    // Inspector stays closed until an event is selected
    expect(html).not.toContain("ISPETTORE EVENTO");

    // Zero task-manager / auto-scheduler jargon anywhere in the rendered HTML
    expect(html).not.toContain("Primo Frame");
    expect(html).not.toContain("Micro-Taglio");
    expect(html).not.toContain("Specchio Durata");
    expect(html).not.toContain("MODALITÀ ESECUZIONE");
  });

  it("opens the right-hand FCPX Event Inspector with Google Calendar fields when an event is selected", () => {
    const today = daysFromCivil(2026, 12, 10);
    const base = createCalendarSession({
      todayDayIndex: today,
      nowEpochMin: civilDateTimeToMin(2026, 12, 10, 10, 30),
    });
    const selectedId = base.events[2]?.id ?? null;
    const withSelection = {
      ...base,
      selectedEventId: selectedId,
    };

    const html = renderToStaticMarkup(<App initialState={withSelection} />);
    expect(html).toContain("ISPETTORE EVENTO");
    expect(html).toContain("Titolo evento");
    expect(html).toContain("Calendario / Traccia");
    expect(html).toContain("Ricorrenza");
    expect(html).toContain("Luogo / Link chiamata");
    expect(html).toContain("Invitati");
  });
});
