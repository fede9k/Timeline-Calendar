import type { Anchor } from "./solver";

export const MINUTES_PER_DAY = 1440;
export const DAYS_IN_WEEK = 7;
export const MINUTES_PER_WEEK = DAYS_IN_WEEK * MINUTES_PER_DAY; // 10080
export const DEFAULT_DAILY_IN_MIN = 540; // 09:00
export const DEFAULT_DAILY_OUT_MIN = 1140; // 19:00

// Off-hours (00:00-09:00 & 19:00-24:00) compress to 12% visual width so daytime blocks stay wide across 7 days
// while keeping early-morning / late-evening events proportionally visible and scrubbing strictly bijective.
export const NIGHT_VISUAL_WEIGHT = 0.12;

export const ITALIAN_DAY_SHORT = ["LUN", "MAR", "MER", "GIO", "VEN", "SAB", "DOM"] as const;
export const ITALIAN_DAY_FULL = [
  "Lunedì",
  "Martedì",
  "Mercoledì",
  "Giovedì",
  "Venerdì",
  "Sabato",
  "Domenica",
] as const;

export function buildNightOffHoursAnchors(
  horizonDays: number,
  dailyInMin: number = DEFAULT_DAILY_IN_MIN,
  dailyOutMin: number = DEFAULT_DAILY_OUT_MIN,
): Anchor[] {
  if (horizonDays <= 1) {
    return [];
  }
  const obstacles: Anchor[] = [];
  for (let d = 0; d < horizonDays - 1; d += 1) {
    obstacles.push({
      id: `__offhours_night_${d}`,
      class: "HARD_LOCKED_ANCHOR",
      startMin: d * MINUTES_PER_DAY + dailyOutMin,
      endMin: (d + 1) * MINUTES_PER_DAY + dailyInMin,
      preBufferMin: 0,
      postBufferMin: 0,
      isAllDay: false,
      isTransparent: false,
    });
  }
  return obstacles;
}

function singleDayVisualSpan(dailyInMin: number, dailyOutMin: number): number {
  const activeSpan = Math.max(0, dailyOutMin - dailyInMin);
  const nightSpan = MINUTES_PER_DAY - activeSpan;
  return activeSpan + nightSpan * NIGHT_VISUAL_WEIGHT;
}

export function realMinuteToVisual(
  realMin: number,
  compressNightHours: boolean,
  dailyInMin: number = DEFAULT_DAILY_IN_MIN,
  dailyOutMin: number = DEFAULT_DAILY_OUT_MIN,
): number {
  if (!compressNightHours) {
    return realMin;
  }
  const clamped = Math.max(0, realMin);
  const dayIndex = Math.floor(clamped / MINUTES_PER_DAY);
  const minuteInDay = clamped - dayIndex * MINUTES_PER_DAY;
  const dayVisSpan = singleDayVisualSpan(dailyInMin, dailyOutMin);
  const baseVis = dayIndex * dayVisSpan;

  if (minuteInDay <= dailyInMin) {
    return baseVis + minuteInDay * NIGHT_VISUAL_WEIGHT;
  }
  const preNightVis = dailyInMin * NIGHT_VISUAL_WEIGHT;
  if (minuteInDay <= dailyOutMin) {
    return baseVis + preNightVis + (minuteInDay - dailyInMin);
  }
  const activeVis = dailyOutMin - dailyInMin;
  return baseVis + preNightVis + activeVis + (minuteInDay - dailyOutMin) * NIGHT_VISUAL_WEIGHT;
}

export function visualToRealMinute(
  visualVal: number,
  compressNightHours: boolean,
  dailyInMin: number = DEFAULT_DAILY_IN_MIN,
  dailyOutMin: number = DEFAULT_DAILY_OUT_MIN,
): number {
  if (!compressNightHours) {
    return visualVal;
  }
  const clampedVis = Math.max(0, visualVal);
  const dayVisSpan = singleDayVisualSpan(dailyInMin, dailyOutMin);
  if (dayVisSpan <= 0) {
    return clampedVis;
  }

  const dayIndex = Math.floor(clampedVis / dayVisSpan);
  const visInDay = clampedVis - dayIndex * dayVisSpan;
  const preNightVis = dailyInMin * NIGHT_VISUAL_WEIGHT;
  const activeVis = dailyOutMin - dailyInMin;

  let minuteInDay: number;
  if (visInDay <= preNightVis) {
    minuteInDay = NIGHT_VISUAL_WEIGHT > 0 ? visInDay / NIGHT_VISUAL_WEIGHT : 0;
  } else if (visInDay <= preNightVis + activeVis) {
    minuteInDay = dailyInMin + (visInDay - preNightVis);
  } else {
    const postVis = visInDay - preNightVis - activeVis;
    minuteInDay = dailyOutMin + (NIGHT_VISUAL_WEIGHT > 0 ? postVis / NIGHT_VISUAL_WEIGHT : 0);
  }

  return dayIndex * MINUTES_PER_DAY + Math.min(MINUTES_PER_DAY, minuteInDay);
}

export function formatClockOnlyMin(totalMinutes: number): string {
  const normalized = Math.max(0, Math.trunc(totalMinutes));
  if (normalized > 0 && normalized % MINUTES_PER_DAY === 0) {
    return "24:00";
  }
  const inDay = normalized % MINUTES_PER_DAY;
  const hours = Math.floor(inDay / 60);
  const mins = inDay % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

export function formatWeekMinuteLabel(totalMinutes: number, horizonDays: number = 7): string {
  const normalized = Math.max(0, Math.trunc(totalMinutes));
  if (horizonDays <= 1) {
    const hours = Math.floor(normalized / 60);
    const mins = normalized % 60;
    return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
  }
  const maxWeekMin = horizonDays * MINUTES_PER_DAY;
  const safeMin = Math.min(maxWeekMin, normalized);
  const dayIndex = Math.min(
    horizonDays - 1,
    Math.floor((safeMin === maxWeekMin && safeMin > 0 ? safeMin - 1 : safeMin) / MINUTES_PER_DAY),
  );
  const dayName = ITALIAN_DAY_SHORT[dayIndex % 7] ?? `G${dayIndex + 1}`;
  const inDay =
    safeMin === (dayIndex + 1) * MINUTES_PER_DAY && safeMin === maxWeekMin
      ? MINUTES_PER_DAY
      : safeMin - dayIndex * MINUTES_PER_DAY;
  const hh = String(Math.floor(inDay / 60)).padStart(2, "0");
  const mm = String(inDay % 60).padStart(2, "0");
  return `${dayName} ${hh}:${mm}`;
}

export function addDaysToIsoDate(baseIsoDate: string, offsetDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseIsoDate.trim());
  if (match === null) {
    return baseIsoDate;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day + Math.trunc(offsetDays));
  const dt = new Date(utcMs);
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatDayHeaderItalian(baseIsoDate: string, dayOffset: number): string {
  const iso = addDaysToIsoDate(baseIsoDate, dayOffset);
  const parts = iso.split("-");
  const dd = parts[2] ?? "01";
  const mm = parts[1] ?? "01";
  const shortName = ITALIAN_DAY_SHORT[((dayOffset % 7) + 7) % 7] ?? "GG";
  return `${shortName} ${dd}/${mm}`;
}
