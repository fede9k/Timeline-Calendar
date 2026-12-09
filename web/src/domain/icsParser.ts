import { type Anchor, classifyRFC5545Item } from "./solver";

export const MAX_ICS_CHARS = 1024 * 1024; // 1 MiB safety ceiling
export const MAX_ICS_COMPONENTS = 2000;
export const DEFAULT_IMPORTED_FIRST_FRAME = "Apri l'elemento ed esegui il primo passo concreto";
export const DEFAULT_VTODO_DURATION_MIN = 30;
const FALLBACK_TARGET_DATE = "1970-01-01";
const MAX_DURATION_TEXT_LEN = 64;
const MAX_DURATION_SECONDS = 366 * 86400;
const MAX_WARNING_TOKEN_CHARS = 48;

export interface ImportedAnchor extends Anchor {
  readonly title: string;
  readonly description: string;
}

export interface ImportedPoolItem {
  readonly id: string;
  readonly parentTaskId: string;
  readonly title: string;
  readonly firstFrame: string;
  readonly durationMin: number;
}

export interface ParsedICSFeedResult {
  readonly targetDate: string;
  readonly anchors: readonly ImportedAnchor[];
  readonly mediaPoolItems: readonly ImportedPoolItem[];
  readonly warnings: readonly string[];
}

interface ContentLine {
  readonly name: string;
  readonly params: ReadonlyMap<string, string>;
  readonly rawValue: string;
}

interface RawCalendarComponent {
  readonly kind: "VEVENT" | "VTODO";
  readonly lines: readonly ContentLine[];
}

type ParsedTemporalValue =
  | {
      readonly kind: "DATE";
      readonly epochDay: number;
      readonly isoDate: string;
    }
  | {
      readonly kind: "DATE_TIME";
      readonly epochMin: number;
      readonly isoDate: string;
    };

export function parseICSFeed(
  rawIcs: string,
  requestedTargetDate?: string,
  horizonDays: number = 1,
): ParsedICSFeedResult {
  const warnings: string[] = [];
  const safeHorizonDays = Math.max(1, Math.min(14, Math.trunc(horizonDays)));

  if (rawIcs.length > MAX_ICS_CHARS) {
    return {
      targetDate: requestedTargetDate ?? FALLBACK_TARGET_DATE,
      anchors: [],
      mediaPoolItems: [],
      warnings: ["ICS feed exceeds 1 MiB safety bound."],
    };
  }

  let explicitEpochDay: number | undefined;
  let normalizedRequestedDate: string | undefined;
  if (requestedTargetDate !== undefined && requestedTargetDate.trim().length > 0) {
    const parsedReq = parseIsoDateToEpochDay(requestedTargetDate.trim());
    if (parsedReq === undefined) {
      warnings.push(
        `Invalid requested targetDate "${previewToken(requestedTargetDate)}"; falling back to feed date.`,
      );
    } else {
      explicitEpochDay = parsedReq;
      normalizedRequestedDate = requestedTargetDate.trim();
    }
  }

  const unfoldedLines = unfoldICSLines(rawIcs);
  const components = extractComponents(unfoldedLines, warnings);

  interface IntermediateEvent {
    readonly uid: string;
    readonly title: string;
    readonly description: string;
    readonly transp: "OPAQUE" | "TRANSPARENT";
    readonly hasExternalAttendees: boolean;
    readonly isAllDay: boolean;
    readonly startEpochDay?: number;
    readonly endEpochDayExclusive?: number;
    readonly startEpochMin?: number;
    readonly endEpochMin?: number;
    readonly firstIsoDate: string;
  }

  const parsedEvents: IntermediateEvent[] = [];
  const mediaPoolItems: ImportedPoolItem[] = [];
  const seenTodoIds = new Set<string>();
  const nextTodoSuffix = new Map<string, number>();

  for (const comp of components) {
    if (comp.kind === "VEVENT") {
      const ev = parseRawEventComponent(comp.lines, warnings);
      if (ev !== undefined) {
        parsedEvents.push(ev);
      }
    } else {
      const todo = parseRawTodoComponent(comp.lines, seenTodoIds, nextTodoSuffix, warnings);
      if (todo !== undefined) {
        mediaPoolItems.push(todo);
      }
    }
  }

  let targetEpochDay = explicitEpochDay;
  let targetDate = normalizedRequestedDate;
  if (targetEpochDay === undefined || targetDate === undefined) {
    const firstEvent = parsedEvents[0];
    if (firstEvent !== undefined) {
      const inferred = parseIsoDateToEpochDay(firstEvent.firstIsoDate);
      if (inferred !== undefined) {
        targetEpochDay = inferred;
        targetDate = firstEvent.firstIsoDate;
      }
    }
  }

  if (targetEpochDay === undefined || targetDate === undefined) {
    targetEpochDay = 0;
    targetDate = FALLBACK_TARGET_DATE;
  }

  const horizonEndEpochDay = targetEpochDay + safeHorizonDays;
  const dayStartEpochMin = targetEpochDay * 1440;
  const dayEndEpochMin = dayStartEpochMin + safeHorizonDays * 1440;
  const totalHorizonMin = safeHorizonDays * 1440;
  const anchors: ImportedAnchor[] = [];
  const usedAnchorIds = new Set<string>();
  const nextAnchorSuffix = new Map<string, number>();

  for (const ev of parsedEvents) {
    if (ev.isAllDay) {
      const startDay = ev.startEpochDay;
      const endDay = ev.endEpochDayExclusive;
      if (startDay === undefined || endDay === undefined) {
        continue;
      }
      if (endDay <= targetEpochDay || startDay >= horizonEndEpochDay) {
        continue;
      }
      const anchorClass = classifyRFC5545Item({
        componentType: "VEVENT",
        isAllDay: true,
        transp: ev.transp,
        hasExternalAttendees: ev.hasExternalAttendees,
        sourceReadonly: true,
      });
      const id = disambiguateId(ev.uid, usedAnchorIds, nextAnchorSuffix);
      const relStartMin =
        safeHorizonDays === 1 ? 0 : Math.max(0, (startDay - targetEpochDay) * 1440);
      const relEndMin =
        safeHorizonDays === 1
          ? 1440
          : Math.min(
              totalHorizonMin,
              Math.max(relStartMin + 1440, (endDay - targetEpochDay) * 1440),
            );
      anchors.push({
        id,
        class: anchorClass,
        startMin: relStartMin,
        endMin: relEndMin,
        preBufferMin: 0,
        postBufferMin: 0,
        isAllDay: true,
        isTransparent: ev.transp === "TRANSPARENT",
        title: ev.title,
        description: ev.description,
      });
      continue;
    }

    const startEpochMin = ev.startEpochMin;
    const endEpochMin = ev.endEpochMin;
    if (startEpochMin === undefined || endEpochMin === undefined) {
      continue;
    }

    const isPointEvent = endEpochMin === startEpochMin;
    const overlapsTargetDay = isPointEvent
      ? startEpochMin >= dayStartEpochMin && startEpochMin < dayEndEpochMin
      : endEpochMin > dayStartEpochMin && startEpochMin < dayEndEpochMin;

    if (!overlapsTargetDay) {
      continue;
    }

    const clampedStart = Math.max(0, startEpochMin - dayStartEpochMin);
    const clampedEnd = isPointEvent
      ? clampedStart
      : Math.min(totalHorizonMin, endEpochMin - dayStartEpochMin);

    const anchorClass = classifyRFC5545Item({
      componentType: "VEVENT",
      isAllDay: false,
      transp: ev.transp,
      hasExternalAttendees: ev.hasExternalAttendees,
      sourceReadonly: true,
    });
    const id = disambiguateId(ev.uid, usedAnchorIds, nextAnchorSuffix);

    anchors.push({
      id,
      class: anchorClass,
      startMin: clampedStart,
      endMin: clampedEnd,
      preBufferMin: 0,
      postBufferMin: 0,
      isAllDay: false,
      isTransparent: ev.transp === "TRANSPARENT",
      title: ev.title,
      description: ev.description,
    });
  }

  anchors.sort((a, b) =>
    a.startMin !== b.startMin ? a.startMin - b.startMin : a.endMin - b.endMin,
  );

  return {
    targetDate,
    anchors,
    mediaPoolItems,
    warnings,
  };
}

export function unfoldICSLines(rawIcs: string): string[] {
  const normalized = rawIcs.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const unfolded = normalized.replace(/\n[ \t]/g, "");
  return unfolded.split("\n").filter((line) => line.length > 0);
}

export function unescapeICSText(raw: string): string {
  if (!raw.includes("\\")) {
    return raw;
  }
  const chunks: string[] = [];
  let segmentStart = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] !== "\\") {
      continue;
    }
    if (i > segmentStart) {
      chunks.push(raw.slice(segmentStart, i));
    }
    const next = raw[i + 1];
    if (next === undefined) {
      chunks.push("\\");
      segmentStart = raw.length;
      break;
    }
    i += 1;
    if (next === "n" || next === "N") {
      chunks.push("\n");
    } else {
      chunks.push(next);
    }
    segmentStart = i + 1;
  }
  if (segmentStart < raw.length) {
    chunks.push(raw.slice(segmentStart));
  }
  return chunks.join("");
}

export function deriveFirstFrameFromDescription(description: string): string {
  const lines = description.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return DEFAULT_IMPORTED_FIRST_FRAME;
}

export function parseRFC5545DurationMin(rawDuration: string): number | undefined {
  const trimmed = rawDuration.trim().toUpperCase();
  if (trimmed.length === 0 || trimmed.length > MAX_DURATION_TEXT_LEN) {
    return undefined;
  }
  const match = /^([+-])?P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)$/.exec(
    trimmed,
  );
  if (match === null) {
    return undefined;
  }
  const sign = match[1] === "-" ? -1 : 1;
  const weeks = match[2] !== undefined ? Number(match[2]) : 0;
  const days = match[3] !== undefined ? Number(match[3]) : 0;
  const hours = match[4] !== undefined ? Number(match[4]) : 0;
  const minutes = match[5] !== undefined ? Number(match[5]) : 0;
  const seconds = match[6] !== undefined ? Number(match[6]) : 0;

  if (
    match[2] === undefined &&
    match[3] === undefined &&
    match[4] === undefined &&
    match[5] === undefined &&
    match[6] === undefined
  ) {
    return undefined;
  }

  const totalSeconds = weeks * 7 * 86400 + days * 86400 + hours * 3600 + minutes * 60 + seconds;
  if (
    !Number.isSafeInteger(totalSeconds) ||
    totalSeconds < 0 ||
    totalSeconds > MAX_DURATION_SECONDS
  ) {
    return undefined;
  }
  if (totalSeconds === 0) {
    return 0;
  }
  const roundedMin = Math.max(1, Math.round(totalSeconds / 60));
  return sign * roundedMin;
}

function extractComponents(lines: readonly string[], warnings: string[]): RawCalendarComponent[] {
  const components: RawCalendarComponent[] = [];
  let activeKind: "VEVENT" | "VTODO" | undefined;
  let activeLines: ContentLine[] = [];
  let subComponentDepth = 0;

  for (const rawLine of lines) {
    const parsed = parseContentLine(rawLine);
    if (parsed === undefined) {
      continue;
    }

    if (parsed.name === "BEGIN") {
      const target = parsed.rawValue.trim().toUpperCase();
      if (activeKind !== undefined) {
        subComponentDepth += 1;
        continue;
      }
      if (target === "VEVENT" || target === "VTODO") {
        if (components.length >= MAX_ICS_COMPONENTS) {
          warnings.push(
            `ICS component ceiling (${MAX_ICS_COMPONENTS}) reached; truncating remainder.`,
          );
          break;
        }
        activeKind = target;
        activeLines = [];
        subComponentDepth = 0;
      }
      continue;
    }

    if (parsed.name === "END") {
      const target = parsed.rawValue.trim().toUpperCase();
      if (activeKind !== undefined) {
        if (subComponentDepth > 0) {
          subComponentDepth -= 1;
          continue;
        }
        if (target === activeKind) {
          components.push({ kind: activeKind, lines: activeLines });
          activeKind = undefined;
          activeLines = [];
        }
      }
      continue;
    }

    if (activeKind !== undefined && subComponentDepth === 0) {
      activeLines.push(parsed);
    }
  }

  return components;
}

function parseContentLine(line: string): ContentLine | undefined {
  let colonIdx = -1;
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ":" && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) {
    return undefined;
  }

  const header = line.slice(0, colonIdx);
  const rawValue = line.slice(colonIdx + 1);
  const segments = splitOutsideQuotes(header, ";");
  const rawPropName = segments[0]?.trim() ?? "";
  if (rawPropName.length === 0) {
    return undefined;
  }

  const dotIdx = rawPropName.indexOf(".");
  const name = (dotIdx >= 0 ? rawPropName.slice(dotIdx + 1) : rawPropName).toUpperCase();
  const params = new Map<string, string>();

  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg === undefined) {
      continue;
    }
    const eqIdx = seg.indexOf("=");
    if (eqIdx <= 0) {
      continue;
    }
    const paramKey = seg.slice(0, eqIdx).trim().toUpperCase();
    let paramVal = seg.slice(eqIdx + 1).trim();
    if (paramVal.length >= 2 && paramVal.startsWith('"') && paramVal.endsWith('"')) {
      paramVal = paramVal.slice(1, -1);
    }
    if (paramKey.length > 0) {
      params.set(paramKey, paramVal);
    }
  }

  return { name, params, rawValue };
}

function splitOutsideQuotes(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let segmentStart = 0;
  let inQuotes = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      parts.push(input.slice(segmentStart, i));
      segmentStart = i + 1;
    }
  }
  parts.push(input.slice(segmentStart));
  return parts;
}

function parseRawEventComponent(
  lines: readonly ContentLine[],
  warnings: string[],
):
  | {
      readonly uid: string;
      readonly title: string;
      readonly description: string;
      readonly transp: "OPAQUE" | "TRANSPARENT";
      readonly hasExternalAttendees: boolean;
      readonly isAllDay: boolean;
      readonly startEpochDay?: number;
      readonly endEpochDayExclusive?: number;
      readonly startEpochMin?: number;
      readonly endEpochMin?: number;
      readonly firstIsoDate: string;
    }
  | undefined {
  let uid = "";
  let summary = "";
  let description = "";
  let transp: "OPAQUE" | "TRANSPARENT" = "OPAQUE";
  let organizer: string | undefined;
  const attendees: string[] = [];
  let dtStartLine: ContentLine | undefined;
  let dtEndLine: ContentLine | undefined;
  let durationRaw: string | undefined;

  for (const line of lines) {
    switch (line.name) {
      case "UID":
        uid = unescapeICSText(line.rawValue).trim();
        break;
      case "SUMMARY":
        summary = unescapeICSText(line.rawValue).trim();
        break;
      case "DESCRIPTION":
        description = unescapeICSText(line.rawValue);
        break;
      case "TRANSP":
        transp = line.rawValue.trim().toUpperCase() === "TRANSPARENT" ? "TRANSPARENT" : "OPAQUE";
        break;
      case "ORGANIZER":
        organizer = normalizeCalendarAddress(line.rawValue);
        break;
      case "ATTENDEE": {
        const addr = normalizeCalendarAddress(line.rawValue);
        if (addr.length > 0) {
          attendees.push(addr);
        }
        break;
      }
      case "DTSTART":
        dtStartLine = line;
        break;
      case "DTEND":
        dtEndLine = line;
        break;
      case "DURATION":
        durationRaw = line.rawValue;
        break;
      default:
        break;
    }
  }

  if (uid.length === 0) {
    warnings.push("Skipped VEVENT missing required UID property.");
    return undefined;
  }
  if (dtStartLine === undefined) {
    warnings.push(`Skipped VEVENT "${previewToken(uid)}" missing DTSTART property.`);
    return undefined;
  }

  const parsedStart = parseTemporalProperty(dtStartLine, warnings);
  if (parsedStart === undefined) {
    warnings.push(
      `Skipped VEVENT "${previewToken(uid)}" with invalid DTSTART "${previewToken(dtStartLine.rawValue)}".`,
    );
    return undefined;
  }

  const hasExternalAttendees =
    attendees.length > 0 &&
    (organizer === undefined ||
      organizer.length === 0 ||
      attendees.some((att) => att !== organizer));

  const title = summary.length > 0 ? summary : uid;

  if (parsedStart.kind === "DATE") {
    let endEpochDayExclusive = parsedStart.epochDay + 1;
    if (dtEndLine !== undefined) {
      const parsedEnd = parseTemporalProperty(dtEndLine, warnings);
      if (parsedEnd?.kind === "DATE" && parsedEnd.epochDay > parsedStart.epochDay) {
        endEpochDayExclusive = parsedEnd.epochDay;
      }
    } else if (durationRaw !== undefined) {
      const durMin = parseRFC5545DurationMin(durationRaw);
      if (durMin !== undefined && durMin > 0) {
        endEpochDayExclusive = parsedStart.epochDay + Math.max(1, Math.ceil(durMin / 1440));
      }
    }

    return {
      uid,
      title,
      description,
      transp,
      hasExternalAttendees,
      isAllDay: true,
      startEpochDay: parsedStart.epochDay,
      endEpochDayExclusive,
      firstIsoDate: parsedStart.isoDate,
    };
  }

  let endEpochMin = parsedStart.epochMin;
  if (dtEndLine !== undefined) {
    const parsedEnd = parseTemporalProperty(dtEndLine, warnings);
    if (parsedEnd !== undefined) {
      const candidateEnd =
        parsedEnd.kind === "DATE" ? parsedEnd.epochDay * 1440 : parsedEnd.epochMin;
      if (candidateEnd < parsedStart.epochMin) {
        warnings.push(`Skipped VEVENT "${previewToken(uid)}" because DTEND precedes DTSTART.`);
        return undefined;
      }
      endEpochMin = candidateEnd;
    }
  } else if (durationRaw !== undefined) {
    const durMin = parseRFC5545DurationMin(durationRaw);
    if (durMin !== undefined && durMin >= 0) {
      endEpochMin = parsedStart.epochMin + durMin;
    }
  }

  return {
    uid,
    title,
    description,
    transp,
    hasExternalAttendees,
    isAllDay: false,
    startEpochMin: parsedStart.epochMin,
    endEpochMin,
    firstIsoDate: parsedStart.isoDate,
  };
}

function parseRawTodoComponent(
  lines: readonly ContentLine[],
  seenTodoIds: Set<string>,
  nextTodoSuffix: Map<string, number>,
  warnings: string[],
): ImportedPoolItem | undefined {
  let uid = "";
  let summary = "";
  let description = "";
  let durationRaw: string | undefined;
  let dtStartLine: ContentLine | undefined;
  let dueLine: ContentLine | undefined;

  for (const line of lines) {
    switch (line.name) {
      case "UID":
        uid = unescapeICSText(line.rawValue).trim();
        break;
      case "SUMMARY":
        summary = unescapeICSText(line.rawValue).trim();
        break;
      case "DESCRIPTION":
        description = unescapeICSText(line.rawValue);
        break;
      case "DURATION":
        durationRaw = line.rawValue;
        break;
      case "DTSTART":
        dtStartLine = line;
        break;
      case "DUE":
        dueLine = line;
        break;
      default:
        break;
    }
  }

  if (uid.length === 0) {
    warnings.push("Skipped VTODO missing required UID property.");
    return undefined;
  }

  const classified = classifyRFC5545Item({
    componentType: "VTODO",
    isAllDay: false,
    transp: "OPAQUE",
    hasExternalAttendees: false,
    sourceReadonly: true,
  });
  if (classified !== "MAGNETIC_CLIP") {
    return undefined;
  }

  let durationMin = DEFAULT_VTODO_DURATION_MIN;
  if (durationRaw !== undefined) {
    const parsedDur = parseRFC5545DurationMin(durationRaw);
    if (parsedDur !== undefined && parsedDur > 0) {
      durationMin = Math.min(720, parsedDur);
    }
  } else if (dtStartLine !== undefined && dueLine !== undefined) {
    const startVal = parseTemporalProperty(dtStartLine, warnings);
    const dueVal = parseTemporalProperty(dueLine, warnings);
    if (startVal !== undefined && dueVal !== undefined) {
      const startMin = startVal.kind === "DATE" ? startVal.epochDay * 1440 : startVal.epochMin;
      const dueMin = dueVal.kind === "DATE" ? dueVal.epochDay * 1440 : dueVal.epochMin;
      if (dueMin > startMin) {
        durationMin = Math.max(5, Math.min(480, dueMin - startMin));
      }
    }
  }

  const id = disambiguateId(`todo-${uid}`, seenTodoIds, nextTodoSuffix);
  const title = summary.length > 0 ? summary : uid;
  const firstFrame = deriveFirstFrameFromDescription(description);

  return {
    id,
    parentTaskId: uid,
    title,
    firstFrame,
    durationMin,
  };
}

function parseTemporalProperty(
  line: ContentLine,
  warnings: string[],
): ParsedTemporalValue | undefined {
  const val = line.rawValue.trim();
  const valueParam = line.params.get("VALUE")?.toUpperCase();

  if (valueParam === "DATE" || /^\d{8}$/.test(val)) {
    const dateMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(val);
    if (dateMatch === null) {
      return undefined;
    }
    const isoDate = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
    const epochDay = parseIsoDateToEpochDay(isoDate);
    if (epochDay === undefined) {
      return undefined;
    }
    return { kind: "DATE", epochDay, isoDate };
  }

  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(val);
  if (dtMatch === null) {
    return undefined;
  }

  const year = Number(dtMatch[1]);
  const month = Number(dtMatch[2]);
  const day = Number(dtMatch[3]);
  const hour = Number(dtMatch[4]);
  const minute = Number(dtMatch[5]);
  const second = dtMatch[6] !== undefined ? Number(dtMatch[6]) : 0;
  const isUtc = dtMatch[7] !== undefined && dtMatch[7].length > 0;

  if (!isValidCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 60) {
    return undefined;
  }

  const tzid = line.params.get("TZID")?.trim();
  let epochMin: number;
  if (isUtc || tzid === undefined || tzid.length === 0) {
    epochMin = Math.floor(Date.UTC(year, month - 1, day, hour, minute, 0) / 60000);
  } else {
    epochMin = resolveWallClockInTimeZoneToEpochMin(year, month, day, hour, minute, tzid, warnings);
  }

  const epochDay = Math.floor(epochMin / 1440);
  const isoDate = epochDayToIsoDate(epochDay);
  return { kind: "DATE_TIME", epochMin, isoDate };
}

function resolveWallClockInTimeZoneToEpochMin(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tzid: string,
  warnings: string[],
): number {
  const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tzid,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });

    const computeOffsetMs = (instantMs: number): number => {
      const parts = formatter.formatToParts(new Date(instantMs));
      let pYear = year;
      let pMonth = month;
      let pDay = day;
      let pHour = hour;
      let pMin = minute;
      for (const part of parts) {
        if (part.type === "year") pYear = Number(part.value);
        else if (part.type === "month") pMonth = Number(part.value);
        else if (part.type === "day") pDay = Number(part.value);
        else if (part.type === "hour") pHour = Number(part.value) % 24;
        else if (part.type === "minute") pMin = Number(part.value);
      }
      const zonedWallAsUtcMs = Date.UTC(pYear, pMonth - 1, pDay, pHour, pMin, 0);
      return zonedWallAsUtcMs - instantMs;
    };

    const firstOffset = computeOffsetMs(naiveUtcMs);
    const firstGuessMs = naiveUtcMs - firstOffset;
    const refinedOffset = computeOffsetMs(firstGuessMs);
    return Math.floor((naiveUtcMs - refinedOffset) / 60000);
  } catch {
    warnings.push(`Unrecognized TZID "${previewToken(tzid)}"; falling back to UTC interpretation.`);
    return Math.floor(naiveUtcMs / 60000);
  }
}

function normalizeCalendarAddress(raw: string): string {
  return unescapeICSText(raw)
    .trim()
    .replace(/^mailto:/i, "")
    .trim()
    .toLowerCase();
}

function disambiguateId(
  baseId: string,
  used: Set<string>,
  nextSuffixByBase: Map<string, number>,
): string {
  if (!used.has(baseId)) {
    used.add(baseId);
    if (!nextSuffixByBase.has(baseId)) {
      nextSuffixByBase.set(baseId, 2);
    }
    return baseId;
  }
  let suffix = nextSuffixByBase.get(baseId) ?? 2;
  while (used.has(`${baseId}-${suffix}`)) {
    suffix += 1;
  }
  const candidate = `${baseId}-${suffix}`;
  used.add(candidate);
  nextSuffixByBase.set(baseId, suffix + 1);
  return candidate;
}

function previewToken(raw: string): string {
  const cleaned = raw.trim();
  if (cleaned.length <= MAX_WARNING_TOKEN_CHARS) {
    return cleaned;
  }
  return `${cleaned.slice(0, MAX_WARNING_TOKEN_CHARS)}...`;
}

function parseIsoDateToEpochDay(iso: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (match === null) {
    return undefined;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) {
    return undefined;
  }
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

function epochDayToIsoDate(epochDay: number): string {
  const dt = new Date(epochDay * 86400000);
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}
