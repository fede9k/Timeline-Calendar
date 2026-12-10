export const MINUTES_PER_HOUR = 60;
export const HOURS_PER_DAY = 24;
export const MINUTES_PER_DAY = 1440;
export const DAYS_PER_WEEK = 7;
export const MINUTES_PER_WEEK = 10080;

export interface CivilDate {
  readonly year: number;
  readonly month: number; // 1..12
  readonly day: number; // 1..31
}

export interface CivilDateTime extends CivilDate {
  readonly hour: number; // 0..23
  readonly minute: number; // 0..59
}

const ITALIAN_WEEKDAYS_SHORT = ["LUN", "MAR", "MER", "GIO", "VEN", "SAB", "DOM"] as const;
const ITALIAN_WEEKDAYS_TITLE = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"] as const;
const ITALIAN_MONTHS_SHORT = [
  "GEN",
  "FEB",
  "MAR",
  "APR",
  "MAG",
  "GIU",
  "LUG",
  "AGO",
  "SET",
  "OTT",
  "NOV",
  "DIC",
] as const;
const ITALIAN_MONTHS_SHORT_TITLE = [
  "Gen",
  "Feb",
  "Mar",
  "Apr",
  "Mag",
  "Giu",
  "Lug",
  "Ago",
  "Set",
  "Ott",
  "Nov",
  "Dic",
] as const;
const ITALIAN_MONTHS_LONG = [
  "Gennaio",
  "Febbraio",
  "Marzo",
  "Aprile",
  "Maggio",
  "Giugno",
  "Luglio",
  "Agosto",
  "Settembre",
  "Ottobre",
  "Novembre",
  "Dicembre",
] as const;

export function isLeapYearCivil(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonthCivil(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYearCivil(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

/**
 * Howard Hinnant's deterministic O(1) days-from-civil algorithm (1970-01-01 === 0).
 * Pure integer wall-clock arithmetic immune to browser timezone / DST shifts.
 */
export function daysFromCivil(year: number, month: number, day: number): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const mp = month + (month > 2 ? -3 : 9);
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/**
 * Howard Hinnant's deterministic O(1) civil-from-days inverse algorithm.
 */
export function civilFromDays(dayIndex: number): CivilDate {
  const z = Math.trunc(dayIndex) + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return {
    year: y + (m <= 2 ? 1 : 0),
    month: m,
    day: d,
  };
}

export function civilDateTimeToMin(
  year: number,
  month: number,
  day: number,
  hour: number = 0,
  minute: number = 0,
): number {
  return daysFromCivil(year, month, day) * MINUTES_PER_DAY + hour * MINUTES_PER_HOUR + minute;
}

export function minToCivilDateTime(epochMin: number): CivilDateTime {
  const whole = Math.floor(epochMin);
  const dayIndex = Math.floor(whole / MINUTES_PER_DAY);
  const minuteOfDay = whole - dayIndex * MINUTES_PER_DAY;
  const civil = civilFromDays(dayIndex);
  return {
    ...civil,
    hour: Math.floor(minuteOfDay / MINUTES_PER_HOUR),
    minute: minuteOfDay % MINUTES_PER_HOUR,
  };
}

export function dayIndexFromMin(epochMin: number): number {
  return Math.floor(epochMin / MINUTES_PER_DAY);
}

/**
 * Returns 0 for Monday (LUN) .. 6 for Sunday (DOM). 1970-01-01 was Thursday (index 3).
 */
export function weekdayMondayZero(dayIndex: number): number {
  const rem = (Math.trunc(dayIndex) + 3) % 7;
  return rem < 0 ? rem + 7 : rem;
}

export function startOfWeekDayIndex(dayIndex: number): number {
  return Math.trunc(dayIndex) - weekdayMondayZero(dayIndex);
}

export function formatIsoDate(civil: CivilDate): string {
  const yyyy = String(civil.year).padStart(4, "0");
  const mm = String(civil.month).padStart(2, "0");
  const dd = String(civil.day).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function formatHHMM(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function minToIsoDateAndTime(epochMin: number): {
  readonly dateIso: string;
  readonly timeHHMM: string;
} {
  const dt = minToCivilDateTime(epochMin);
  return {
    dateIso: formatIsoDate(dt),
    timeHHMM: formatHHMM(dt.hour, dt.minute),
  };
}

export function parseIsoDateCivil(dateIso: string): CivilDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonthCivil(year, month)) {
    return null;
  }
  return { year, month, day };
}

export function parseIsoDateAndTimeToMin(
  dateIso: string,
  timeHHMM: string = "00:00",
): number | null {
  const date = parseIsoDateCivil(dateIso);
  if (date === null) {
    return null;
  }
  const tMatch = /^(\d{1,2}):(\d{2})$/.exec(timeHHMM.trim());
  if (tMatch === null) {
    return null;
  }
  const hour = Number(tMatch[1]);
  const minute = Number(tMatch[2]);
  if (hour === 24 && minute === 0) {
    return civilDateTimeToMin(date.year, date.month, date.day, 0, 0) + MINUTES_PER_DAY;
  }
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return civilDateTimeToMin(date.year, date.month, date.day, hour, minute);
}

export function addMonthsCivil(date: CivilDate, deltaMonths: number): CivilDate {
  const zeroBasedMonth = date.year * 12 + (date.month - 1) + Math.trunc(deltaMonths);
  const nextYear = Math.floor(zeroBasedMonth / 12);
  const nextMonth = zeroBasedMonth - nextYear * 12 + 1;
  const maxDay = daysInMonthCivil(nextYear, nextMonth);
  return {
    year: nextYear,
    month: nextMonth,
    day: Math.min(date.day, maxDay),
  };
}

export function addYearsCivil(date: CivilDate, deltaYears: number): CivilDate {
  const nextYear = date.year + Math.trunc(deltaYears);
  const maxDay = daysInMonthCivil(nextYear, date.month);
  return {
    year: nextYear,
    month: date.month,
    day: Math.min(date.day, maxDay),
  };
}

export function formatDayRulerLabelItalian(dayIndex: number, compact: boolean = false): string {
  const civil = civilFromDays(dayIndex);
  const wd = ITALIAN_WEEKDAYS_SHORT[weekdayMondayZero(dayIndex)] ?? "LUN";
  const mon = ITALIAN_MONTHS_SHORT[civil.month - 1] ?? "GEN";
  if (compact) {
    return `${wd} ${civil.day}`;
  }
  return `${wd} ${civil.day} ${mon}`;
}

export function formatTimeOnlyMin(epochMin: number): string {
  const dt = minToCivilDateTime(epochMin);
  return formatHHMM(dt.hour, dt.minute);
}

export function formatEventTimeRangeItalian(
  startMin: number,
  endMin: number,
  isAllDay: boolean,
): string {
  if (isAllDay) {
    const startDay = dayIndexFromMin(startMin);
    const endDayExclusive = Math.max(startDay + 1, dayIndexFromMin(endMin));
    const days = endDayExclusive - startDay;
    return days > 1 ? `Tutto il giorno (${days}g)` : "Tutto il giorno";
  }
  const sDay = dayIndexFromMin(startMin);
  const eDay = dayIndexFromMin(Math.max(startMin, endMin - 1));
  if (sDay === eDay) {
    return `${formatTimeOnlyMin(startMin)}–${formatTimeOnlyMin(endMin)}`;
  }
  const sCivil = civilFromDays(sDay);
  const eCivil = civilFromDays(eDay);
  return `${sCivil.day}/${sCivil.month} ${formatTimeOnlyMin(startMin)} → ${eCivil.day}/${eCivil.month} ${formatTimeOnlyMin(endMin)}`;
}

export function formatSkimmerBadgeItalian(epochMin: number): string {
  const dayIdx = dayIndexFromMin(epochMin);
  const civil = civilFromDays(dayIdx);
  const wd = ITALIAN_WEEKDAYS_SHORT[weekdayMondayZero(dayIdx)] ?? "LUN";
  const mon = ITALIAN_MONTHS_SHORT[civil.month - 1] ?? "GEN";
  const dt = minToCivilDateTime(epochMin);
  return `${wd} ${civil.day} ${mon} • ${formatHHMM(dt.hour, dt.minute)}`;
}

export function formatVisibleRangeHeaderItalian(
  windowStartMin: number,
  windowEndMin: number,
): string {
  const startDay = dayIndexFromMin(windowStartMin);
  const endDay = dayIndexFromMin(Math.max(windowStartMin, windowEndMin - 1));
  const a = civilFromDays(startDay);
  const b = civilFromDays(endDay);
  const wdA = ITALIAN_WEEKDAYS_TITLE[weekdayMondayZero(startDay)] ?? "Lun";
  const wdB = ITALIAN_WEEKDAYS_TITLE[weekdayMondayZero(endDay)] ?? "Dom";
  const monLongA = ITALIAN_MONTHS_LONG[a.month - 1] ?? "Gennaio";
  const monShortA = ITALIAN_MONTHS_SHORT_TITLE[a.month - 1] ?? "Gen";
  const monShortB = ITALIAN_MONTHS_SHORT_TITLE[b.month - 1] ?? "Gen";

  if (startDay === endDay) {
    return `${wdA} ${a.day} ${monLongA} ${a.year}`;
  }
  if (a.year === b.year && a.month === b.month) {
    return `${monLongA} ${a.year}  •  ${wdA} ${a.day} – ${wdB} ${b.day} ${monShortB}`;
  }
  if (a.year === b.year) {
    return `${wdA} ${a.day} ${monShortA} – ${wdB} ${b.day} ${monShortB} ${a.year}`;
  }
  return `${a.day} ${monShortA} ${a.year} – ${b.day} ${monShortB} ${b.year}`;
}

export function formatDurationBadgeItalian(durationMin: number): string {
  const safe = Math.max(0, Math.round(durationMin));
  if (safe >= MINUTES_PER_DAY && safe % MINUTES_PER_DAY === 0) {
    const days = safe / MINUTES_PER_DAY;
    return days === 1 ? "1 giorno" : `${days} giorni`;
  }
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) {
    return `${mins} min`;
  }
  if (mins === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${mins}m`;
}
