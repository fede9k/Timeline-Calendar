import { serializeCalendarToIcs } from "../domain/calendarIcs";
import type { CalendarEvent, CalendarTrack, RecurrenceFreq } from "../domain/calendarModel";
import { MAX_VIEWPORT_SPAN_MIN, MIN_VIEWPORT_SPAN_MIN } from "../domain/calendarSession";
import {
  type CivilDate,
  civilDateTimeToMin,
  dayIndexFromMin,
  daysFromCivil,
  daysInMonthCivil,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  MINUTES_PER_WEEK,
  startOfWeekDayIndex,
} from "../domain/civilTime";

export const MINIMAP_HEIGHT_PX = 34;

export interface ZoomPresetSpec {
  readonly label: string;
  readonly fullLabel: string;
  readonly spanMin: number;
}

export const ZOOM_PRESETS: readonly ZoomPresetSpec[] = [
  { label: "6h", fullLabel: "Scala: 6 Ore", spanMin: 6 * MINUTES_PER_HOUR },
  { label: "Giorno", fullLabel: "Scala: Giorno", spanMin: MINUTES_PER_DAY },
  { label: "3g", fullLabel: "Scala: 3 Giorni", spanMin: 3 * MINUTES_PER_DAY },
  { label: "Settimana", fullLabel: "Scala: Settimana", spanMin: MINUTES_PER_WEEK },
  { label: "2 Sett", fullLabel: "Scala: 2 Settimane", spanMin: 14 * MINUTES_PER_DAY },
  { label: "Mese", fullLabel: "Scala: Mese", spanMin: 30 * MINUTES_PER_DAY },
];

export const RECURRENCE_OPTIONS: readonly {
  readonly value: RecurrenceFreq;
  readonly label: string;
}[] = [
  { value: "NONE", label: "Non si ripete" },
  { value: "DAILY", label: "Ogni giorno" },
  { value: "WEEKLY", label: "Ogni settimana" },
  { value: "MONTHLY", label: "Ogni mese" },
  { value: "YEARLY", label: "Ogni anno" },
];

export function readCurrentWallClock(): {
  readonly todayDayIndex: number;
  readonly nowEpochMin: number;
} {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  return {
    todayDayIndex: daysFromCivil(y, m, d),
    nowEpochMin: civilDateTimeToMin(y, m, d, now.getHours(), now.getMinutes()),
  };
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function spanToLogSlider(spanMin: number): number {
  const minLog = Math.log(MIN_VIEWPORT_SPAN_MIN);
  const maxLog = Math.log(MAX_VIEWPORT_SPAN_MIN);
  const clamped = Math.max(MIN_VIEWPORT_SPAN_MIN, Math.min(MAX_VIEWPORT_SPAN_MIN, spanMin));
  return Math.round(((Math.log(clamped) - minLog) / (maxLog - minLog)) * 1000);
}

export function logSliderToSpan(sliderVal: number): number {
  const minLog = Math.log(MIN_VIEWPORT_SPAN_MIN);
  const maxLog = Math.log(MAX_VIEWPORT_SPAN_MIN);
  const ratio = Math.max(0, Math.min(1, sliderVal / 1000));
  return Math.round(Math.exp(minLog + ratio * (maxLog - minLog)));
}

export function computeCenteredPresetViewport(
  currentStartMin: number,
  currentSpanMin: number,
  targetSpanMin: number,
): { readonly viewportStartMin: number; readonly viewportSpanMin: number } {
  const centerMin = currentStartMin + currentSpanMin / 2;
  let nextStart = Math.round(centerMin - targetSpanMin / 2);
  if (targetSpanMin === MINUTES_PER_DAY) {
    nextStart = Math.floor(centerMin / MINUTES_PER_DAY) * MINUTES_PER_DAY;
  } else if (targetSpanMin === MINUTES_PER_WEEK) {
    const centerDay = Math.floor(centerMin / MINUTES_PER_DAY);
    nextStart = startOfWeekDayIndex(centerDay) * MINUTES_PER_DAY;
  }
  return { viewportStartMin: nextStart, viewportSpanMin: targetSpanMin };
}

export function parseFlexibleDateQuery(raw: string, fallbackYear: number): CivilDate | null {
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (iso !== null) {
    return validateCivil(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const euroFull = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (euroFull !== null) {
    return validateCivil(Number(euroFull[3]), Number(euroFull[2]), Number(euroFull[1]));
  }
  const euroShort = /^(\d{1,2})\/(\d{1,2})$/.exec(trimmed);
  if (euroShort !== null) {
    return validateCivil(fallbackYear, Number(euroShort[2]), Number(euroShort[1]));
  }
  return null;
}

function validateCivil(year: number, month: number, day: number): CivilDate | null {
  if (year < 1900 || year > 2200 || month < 1 || month > 12) {
    return null;
  }
  if (day < 1 || day > daysInMonthCivil(year, month)) {
    return null;
  }
  return { year, month, day };
}

export function computeJumpTodayStartMin(
  todayDayIndex: number,
  nowEpochMin: number,
  viewportSpanMin: number,
): number {
  if (viewportSpanMin >= 6 * MINUTES_PER_DAY && viewportSpanMin <= 8 * MINUTES_PER_DAY) {
    return startOfWeekDayIndex(todayDayIndex) * MINUTES_PER_DAY;
  }
  if (viewportSpanMin === MINUTES_PER_DAY) {
    return todayDayIndex * MINUTES_PER_DAY;
  }
  return Math.round(nowEpochMin - viewportSpanMin * 0.35);
}

export function computePeriodStepDeltaMin(viewportSpanMin: number): number {
  if (viewportSpanMin >= MINUTES_PER_DAY) {
    return Math.max(1, Math.round(viewportSpanMin / MINUTES_PER_DAY)) * MINUTES_PER_DAY;
  }
  return Math.max(
    MINUTES_PER_HOUR,
    Math.round(viewportSpanMin / MINUTES_PER_HOUR) * MINUTES_PER_HOUR,
  );
}

export function computeFocusedEventViewportStartMin(
  event: Pick<CalendarEvent, "startMin" | "endMin">,
  viewportSpanMin: number,
): number {
  const startDay = dayIndexFromMin(event.startMin);
  if (viewportSpanMin === MINUTES_PER_DAY) {
    const endDay = dayIndexFromMin(Math.max(event.startMin, event.endMin - 1));
    if (startDay === endDay) {
      return startDay * MINUTES_PER_DAY;
    }
  }
  if (viewportSpanMin === MINUTES_PER_WEEK) {
    return startOfWeekDayIndex(startDay) * MINUTES_PER_DAY;
  }
  if (viewportSpanMin >= 2 * MINUTES_PER_DAY) {
    return dayIndexFromMin(Math.round(event.startMin - viewportSpanMin * 0.32)) * MINUTES_PER_DAY;
  }
  return Math.round(event.startMin - viewportSpanMin * 0.32);
}

export function triggerIcsDownload(
  tracks: readonly CalendarTrack[],
  events: readonly CalendarEvent[],
): void {
  const ics = serializeCalendarToIcs(tracks, events);
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "timeline-calendar.ics";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
