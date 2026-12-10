import {
  type CalendarEvent,
  type CalendarTrack,
  normalizeEventBounds,
  recurrenceToRRule,
  rruleToRecurrence,
} from "./calendarModel";
import {
  civilDateTimeToMin,
  daysFromCivil,
  daysInMonthCivil,
  MINUTES_PER_DAY,
  minToCivilDateTime,
} from "./civilTime";

export interface ParsedCalendarIcsResult {
  readonly calendarName: string | null;
  readonly events: readonly CalendarEvent[];
  readonly warnings: readonly string[];
}

export function unfoldIcsLines(rawIcs: string): string[] {
  const normalized = rawIcs.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const unfolded: string[] = [];

  for (const line of rawLines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] = `${unfolded[unfolded.length - 1] ?? ""}${line.slice(1)}`;
    } else {
      unfolded.push(line);
    }
  }
  return unfolded;
}

export function parseCalendarIcs(
  rawIcs: string,
  defaultTrackId: string,
  tracks: readonly CalendarTrack[] = [],
): ParsedCalendarIcsResult {
  const lines = unfoldIcsLines(rawIcs);
  const warnings: string[] = [];
  const events: CalendarEvent[] = [];
  let calendarName: string | null = null;

  let inEvent = false;
  let props: Map<string, { readonly params: string; readonly value: string }[]> = new Map();
  let seq = 1;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const upper = trimmed.toUpperCase();
    if (!inEvent && upper.startsWith("X-WR-CALNAME:")) {
      calendarName = unescapeIcsText(trimmed.slice("X-WR-CALNAME:".length).trim());
      continue;
    }
    if (upper === "BEGIN:VEVENT") {
      inEvent = true;
      props = new Map();
      continue;
    }
    if (upper === "END:VEVENT") {
      if (inEvent) {
        const parsed = buildEventFromVEventProps(props, defaultTrackId, tracks, seq, warnings);
        if (parsed !== null) {
          events.push(parsed);
          seq += 1;
        }
      }
      inEvent = false;
      continue;
    }
    if (!inEvent) {
      continue;
    }

    const colonIdx = findUnquotedColon(trimmed);
    if (colonIdx <= 0) {
      continue;
    }
    const head = trimmed.slice(0, colonIdx);
    const value = trimmed.slice(colonIdx + 1);
    const semiIdx = head.indexOf(";");
    const propName = (semiIdx >= 0 ? head.slice(0, semiIdx) : head).toUpperCase();
    const params = semiIdx >= 0 ? head.slice(semiIdx + 1) : "";
    const existing = props.get(propName) ?? [];
    existing.push({ params, value });
    props.set(propName, existing);
  }

  return {
    calendarName,
    events,
    warnings,
  };
}

export function serializeCalendarToIcs(
  tracks: readonly CalendarTrack[],
  events: readonly CalendarEvent[],
): string {
  const trackMap = new Map<string, CalendarTrack>();
  for (const t of tracks) {
    trackMap.set(t.id, t);
  }

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Timeline-Calendar//Calendario Orizzontale NLE//IT",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  for (const ev of events) {
    const track = trackMap.get(ev.trackId);
    lines.push("BEGIN:VEVENT");
    lines.push(foldIcsLine(`UID:${ev.uid || `${ev.id}@timeline-calendar.local`}`));
    lines.push(foldIcsLine(`SUMMARY:${escapeIcsText(ev.title)}`));

    if (ev.isAllDay) {
      lines.push(`DTSTART;VALUE=DATE:${formatIcsDateOnly(ev.startMin)}`);
      lines.push(
        `DTEND;VALUE=DATE:${formatIcsDateOnly(Math.max(ev.startMin + MINUTES_PER_DAY, ev.endMin))}`,
      );
    } else {
      lines.push(`DTSTART:${formatIcsDateTimeLocal(ev.startMin)}`);
      lines.push(`DTEND:${formatIcsDateTimeLocal(ev.endMin)}`);
    }

    if (ev.location.trim().length > 0) {
      lines.push(foldIcsLine(`LOCATION:${escapeIcsText(ev.location.trim())}`));
    }
    if (ev.description.trim().length > 0) {
      lines.push(foldIcsLine(`DESCRIPTION:${escapeIcsText(ev.description.trim())}`));
    }
    if (track !== undefined) {
      lines.push(foldIcsLine(`CATEGORIES:${escapeIcsText(track.name)}`));
    }
    const rrule = recurrenceToRRule(ev.recurrence);
    if (rrule.length > 0) {
      lines.push(`RRULE:${rrule}`);
    }
    for (const attendee of ev.attendees) {
      const clean = attendee.trim();
      if (clean.length > 0) {
        const mailto = clean.toLowerCase().startsWith("mailto:") ? clean : `mailto:${clean}`;
        lines.push(foldIcsLine(`ATTENDEE:${mailto}`));
      }
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

function buildEventFromVEventProps(
  props: Map<string, { readonly params: string; readonly value: string }[]>,
  defaultTrackId: string,
  tracks: readonly CalendarTrack[],
  seq: number,
  warnings: string[],
): CalendarEvent | null {
  const dtStartProp = props.get("DTSTART")?.[0];
  if (dtStartProp === undefined) {
    warnings.push(`VEVENT #${seq} ignorato: DTSTART mancante.`);
    return null;
  }

  const startParsed = parseIcsTimestamp(dtStartProp.value, dtStartProp.params);
  if (startParsed === null) {
    warnings.push(`VEVENT #${seq} ignorato: formato DTSTART non valido (${dtStartProp.value}).`);
    return null;
  }

  const dtEndProp = props.get("DTEND")?.[0];
  const durationProp = props.get("DURATION")?.[0];
  let endMin = startParsed.min + (startParsed.isAllDay ? MINUTES_PER_DAY : 60);

  if (dtEndProp !== undefined) {
    const endParsed = parseIcsTimestamp(dtEndProp.value, dtEndProp.params);
    if (endParsed !== null) {
      endMin = endParsed.min;
    }
  } else if (durationProp !== undefined) {
    const durMin = parseIcsDurationMin(durationProp.value);
    if (durMin !== null && durMin > 0) {
      endMin = startParsed.min + durMin;
    }
  }

  const rawUid = props.get("UID")?.[0]?.value.trim() ?? `ics-event-${seq}`;
  const cleanId = sanitizeId(rawUid, seq);
  const title =
    unescapeIcsText(props.get("SUMMARY")?.[0]?.value.trim() ?? "") || "Evento senza titolo";
  const location = unescapeIcsText(props.get("LOCATION")?.[0]?.value.trim() ?? "");
  const description = unescapeIcsText(props.get("DESCRIPTION")?.[0]?.value.trim() ?? "");
  const rrule = props.get("RRULE")?.[0]?.value.trim();

  const categoryRaw = unescapeIcsText(props.get("CATEGORIES")?.[0]?.value.trim() ?? "");
  const matchedTrack =
    categoryRaw.length > 0
      ? tracks.find((t) => t.name.toLowerCase() === categoryRaw.split(",")[0]?.trim().toLowerCase())
      : undefined;

  const attendees = (props.get("ATTENDEE") ?? [])
    .map((entry) => entry.value.trim().replace(/^mailto:/i, ""))
    .filter((email) => email.length > 0);

  const bounds = normalizeEventBounds(startParsed.min, endMin, startParsed.isAllDay);
  return {
    id: cleanId,
    uid: rawUid,
    trackId: matchedTrack?.id ?? defaultTrackId,
    title,
    startMin: bounds.startMin,
    endMin: bounds.endMin,
    isAllDay: startParsed.isAllDay,
    location,
    description,
    recurrence: rruleToRecurrence(rrule),
    attendees,
  };
}

function parseIcsTimestamp(
  rawValue: string,
  rawParams: string,
): { readonly min: number; readonly isAllDay: boolean } | null {
  const val = rawValue.trim();
  const isDateParam =
    rawParams.toUpperCase().includes("VALUE=DATE") &&
    !rawParams.toUpperCase().includes("VALUE=DATE-TIME");

  const dateOnlyMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(val);
  if (dateOnlyMatch !== null) {
    const y = Number(dateOnlyMatch[1]);
    const m = Number(dateOnlyMatch[2]);
    const d = Number(dateOnlyMatch[3]);
    if (m < 1 || m > 12 || d < 1 || d > daysInMonthCivil(y, m)) {
      return null;
    }
    return { min: daysFromCivil(y, m, d) * MINUTES_PER_DAY, isAllDay: true };
  }

  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(val);
  if (dtMatch !== null) {
    const y = Number(dtMatch[1]);
    const m = Number(dtMatch[2]);
    const d = Number(dtMatch[3]);
    const hh = Number(dtMatch[4]);
    const mm = Number(dtMatch[5]);
    if (m < 1 || m > 12 || d < 1 || d > daysInMonthCivil(y, m) || hh > 23 || mm > 59) {
      return null;
    }
    return {
      min: civilDateTimeToMin(y, m, d, hh, mm),
      isAllDay: isDateParam,
    };
  }
  return null;
}

function parseIcsDurationMin(raw: string): number | null {
  const match = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    raw.trim(),
  );
  if (match === null) {
    return null;
  }
  const weeks = Number(match[1] ?? "0");
  const days = Number(match[2] ?? "0");
  const hours = Number(match[3] ?? "0");
  const mins = Number(match[4] ?? "0");
  return weeks * 7 * MINUTES_PER_DAY + days * MINUTES_PER_DAY + hours * 60 + mins;
}

function findUnquotedColon(line: string): number {
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ":" && !inQuotes) {
      return i;
    }
  }
  return -1;
}

function sanitizeId(uid: string, fallbackSeq: number): string {
  const cleaned = uid.replace(/[^a-zA-Z0-9._@-]/g, "-").slice(0, 96);
  return cleaned.length > 0 ? cleaned : `ev-${fallbackSeq}`;
}

function formatIcsDateOnly(epochMin: number): string {
  const dt = minToCivilDateTime(epochMin);
  return `${String(dt.year).padStart(4, "0")}${String(dt.month).padStart(2, "0")}${String(dt.day).padStart(2, "0")}`;
}

function formatIcsDateTimeLocal(epochMin: number): string {
  const dt = minToCivilDateTime(epochMin);
  return (
    `${String(dt.year).padStart(4, "0")}` +
    `${String(dt.month).padStart(2, "0")}` +
    `${String(dt.day).padStart(2, "0")}T` +
    `${String(dt.hour).padStart(2, "0")}` +
    `${String(dt.minute).padStart(2, "0")}00`
  );
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function unescapeIcsText(text: string): string {
  return text
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function foldIcsLine(line: string): string {
  if (line.length <= 74) {
    return line;
  }
  const chunks: string[] = [line.slice(0, 74)];
  for (let offset = 74; offset < line.length; offset += 73) {
    chunks.push(` ${line.slice(offset, offset + 73)}`);
  }
  return chunks.join("\r\n");
}
