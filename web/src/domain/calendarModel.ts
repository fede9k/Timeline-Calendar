import {
  addMonthsCivil,
  addYearsCivil,
  civilDateTimeToMin,
  dayIndexFromMin,
  MINUTES_PER_DAY,
  MINUTES_PER_WEEK,
  minToCivilDateTime,
} from "./civilTime";

export type RecurrenceFreq = "NONE" | "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export type NleToolMode = "SELECT" | "BLADE" | "HAND";

export interface CalendarTrack {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly visible: boolean;
  readonly sortOrder: number;
  readonly isReadonly?: boolean;
}

export interface CalendarEvent {
  readonly id: string;
  readonly uid: string;
  readonly trackId: string;
  readonly title: string;
  readonly startMin: number;
  readonly endMin: number;
  readonly isAllDay: boolean;
  readonly location: string;
  readonly description: string;
  readonly recurrence: RecurrenceFreq;
  readonly attendees: readonly string[];
  readonly sourceReadonly?: boolean;
}

export interface ExpandedCalendarInstance {
  readonly instanceId: string;
  readonly masterEventId: string;
  readonly uid: string;
  readonly trackId: string;
  readonly title: string;
  readonly startMin: number;
  readonly endMin: number;
  readonly isAllDay: boolean;
  readonly location: string;
  readonly description: string;
  readonly recurrence: RecurrenceFreq;
  readonly attendees: readonly string[];
  readonly isRecurringOccurrence: boolean;
  readonly sourceReadonly: boolean;
}

const MAX_RECURRENCE_EXPANSIONS_PER_EVENT = 400;

export function recurrenceToRRule(freq: RecurrenceFreq): string {
  switch (freq) {
    case "DAILY":
      return "FREQ=DAILY";
    case "WEEKLY":
      return "FREQ=WEEKLY";
    case "MONTHLY":
      return "FREQ=MONTHLY";
    case "YEARLY":
      return "FREQ=YEARLY";
    case "NONE":
      return "";
  }
}

export function rruleToRecurrence(rrule: string | undefined): RecurrenceFreq {
  if (rrule === undefined || rrule.trim().length === 0) {
    return "NONE";
  }
  const upper = rrule.toUpperCase();
  if (upper.includes("FREQ=DAILY")) {
    return "DAILY";
  }
  if (upper.includes("FREQ=WEEKLY")) {
    return "WEEKLY";
  }
  if (upper.includes("FREQ=MONTHLY")) {
    return "MONTHLY";
  }
  if (upper.includes("FREQ=YEARLY")) {
    return "YEARLY";
  }
  return "NONE";
}

export function normalizeEventBounds(
  startMin: number,
  endMin: number,
  isAllDay: boolean,
): { readonly startMin: number; readonly endMin: number } {
  if (isAllDay) {
    const startDay = dayIndexFromMin(startMin);
    const rawEndDay = dayIndexFromMin(endMin);
    const endDay = Math.max(startDay + 1, rawEndDay);
    return {
      startMin: startDay * MINUTES_PER_DAY,
      endMin: endDay * MINUTES_PER_DAY,
    };
  }
  const s = Math.round(startMin);
  const e = Math.max(s + 15, Math.round(endMin));
  return { startMin: s, endMin: e };
}

/**
 * Projects master CalendarEvents (including DAILY/WEEKLY/MONTHLY/YEARLY recurring series)
 * into concrete time instances overlapping [windowStartMin, windowEndMin].
 */
export function expandEventsInWindow(
  events: readonly CalendarEvent[],
  visibleTrackIds: ReadonlySet<string>,
  windowStartMin: number,
  windowEndMin: number,
): ExpandedCalendarInstance[] {
  if (windowEndMin <= windowStartMin) {
    return [];
  }

  const out: ExpandedCalendarInstance[] = [];

  for (const ev of events) {
    if (!visibleTrackIds.has(ev.trackId)) {
      continue;
    }
    const duration = Math.max(15, ev.endMin - ev.startMin);

    if (ev.recurrence === "NONE") {
      if (ev.endMin > windowStartMin && ev.startMin < windowEndMin) {
        out.push(toInstance(ev, ev.id, ev.startMin, ev.endMin, false));
      }
      continue;
    }

    if (ev.endMin <= windowStartMin && ev.recurrence === "DAILY") {
      const jumpDays = Math.max(0, Math.floor((windowStartMin - ev.endMin) / MINUTES_PER_DAY));
      for (let step = jumpDays; step < jumpDays + MAX_RECURRENCE_EXPANSIONS_PER_EVENT; step += 1) {
        const occStart = ev.startMin + step * MINUTES_PER_DAY;
        const occEnd = occStart + duration;
        if (occStart >= windowEndMin) {
          break;
        }
        if (occEnd > windowStartMin) {
          out.push(
            toInstance(ev, step === 0 ? ev.id : `${ev.id}@${occStart}`, occStart, occEnd, step > 0),
          );
        }
      }
      continue;
    }

    if (ev.recurrence === "DAILY" || ev.recurrence === "WEEKLY") {
      const stride = ev.recurrence === "DAILY" ? MINUTES_PER_DAY : MINUTES_PER_WEEK;
      const firstIndex =
        ev.endMin < windowStartMin
          ? Math.max(0, Math.floor((windowStartMin - ev.endMin) / stride))
          : 0;
      for (let idx = firstIndex; idx < firstIndex + MAX_RECURRENCE_EXPANSIONS_PER_EVENT; idx += 1) {
        const occStart = ev.startMin + idx * stride;
        const occEnd = occStart + duration;
        if (occStart >= windowEndMin) {
          break;
        }
        if (occEnd > windowStartMin) {
          out.push(
            toInstance(ev, idx === 0 ? ev.id : `${ev.id}@${occStart}`, occStart, occEnd, idx > 0),
          );
        }
      }
      continue;
    }

    // MONTHLY or YEARLY civil calendar recurrence
    const baseDt = minToCivilDateTime(ev.startMin);
    for (let idx = 0; idx < MAX_RECURRENCE_EXPANSIONS_PER_EVENT; idx += 1) {
      const nextDate =
        ev.recurrence === "MONTHLY" ? addMonthsCivil(baseDt, idx) : addYearsCivil(baseDt, idx);
      const occStart = civilDateTimeToMin(
        nextDate.year,
        nextDate.month,
        nextDate.day,
        baseDt.hour,
        baseDt.minute,
      );
      const occEnd = occStart + duration;
      if (occStart >= windowEndMin) {
        break;
      }
      if (occEnd > windowStartMin) {
        out.push(
          toInstance(ev, idx === 0 ? ev.id : `${ev.id}@${occStart}`, occStart, occEnd, idx > 0),
        );
      }
    }
  }

  return out;
}

function toInstance(
  ev: CalendarEvent,
  instanceId: string,
  startMin: number,
  endMin: number,
  isRecurringOccurrence: boolean,
): ExpandedCalendarInstance {
  return {
    instanceId,
    masterEventId: ev.id,
    uid: ev.uid,
    trackId: ev.trackId,
    title: ev.title,
    startMin,
    endMin,
    isAllDay: ev.isAllDay,
    location: ev.location,
    description: ev.description,
    recurrence: ev.recurrence,
    attendees: ev.attendees,
    isRecurringOccurrence,
    sourceReadonly: Boolean(ev.sourceReadonly),
  };
}
