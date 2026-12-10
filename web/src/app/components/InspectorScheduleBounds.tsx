import type { CalendarEvent } from "../../domain/calendarModel";
import {
  MINUTES_PER_DAY,
  minToIsoDateAndTime,
  parseIsoDateAndTimeToMin,
} from "../../domain/civilTime";
import { DarkDateTimeStepper } from "./InspectorFields";

export interface InspectorScheduleBoundsProps {
  readonly event: CalendarEvent;
  readonly onUpdateBounds: (patch: {
    readonly startMin?: number;
    readonly endMin?: number;
  }) => void;
}

export function InspectorScheduleBounds({ event, onUpdateBounds }: InspectorScheduleBoundsProps) {
  const startIso = minToIsoDateAndTime(event.startMin);
  const endIso = minToIsoDateAndTime(
    event.isAllDay ? Math.max(event.startMin, event.endMin - MINUTES_PER_DAY) : event.endMin,
  );
  const durationMin = Math.max(15, event.endMin - event.startMin);

  return (
    <>
      <div className="nle-field-group">
        <span className="nle-field-label">Inizio</span>
        <div className="nle-datetime-row">
          <DarkDateTimeStepper
            kind="date"
            ariaLabel="Data inizio"
            value={startIso.dateIso}
            onStep={(days) => {
              const nextStart = event.startMin + days * MINUTES_PER_DAY;
              onUpdateBounds({ startMin: nextStart, endMin: nextStart + durationMin });
            }}
            onCommitText={(txt) => {
              const parsed = parseIsoDateAndTimeToMin(
                txt,
                event.isAllDay ? "00:00" : startIso.timeHHMM,
              );
              if (parsed !== null) {
                onUpdateBounds({ startMin: parsed, endMin: parsed + durationMin });
              }
            }}
          />
          {!event.isAllDay && (
            <DarkDateTimeStepper
              kind="time"
              ariaLabel="Ora inizio"
              value={startIso.timeHHMM}
              onStep={(quarters) => {
                const nextStart = event.startMin + quarters * 15;
                onUpdateBounds({
                  startMin: nextStart,
                  endMin: Math.max(nextStart + 15, event.endMin),
                });
              }}
              onCommitText={(txt) => {
                const parsed = parseIsoDateAndTimeToMin(startIso.dateIso, txt);
                if (parsed !== null) {
                  onUpdateBounds({
                    startMin: parsed,
                    endMin: Math.max(parsed + 15, event.endMin),
                  });
                }
              }}
            />
          )}
        </div>
      </div>

      <div className="nle-field-group">
        <span className="nle-field-label">Fine</span>
        <div className="nle-datetime-row">
          <DarkDateTimeStepper
            kind="date"
            ariaLabel="Data fine"
            value={endIso.dateIso}
            onStep={(days) => {
              const nextEnd = event.endMin + days * MINUTES_PER_DAY;
              const minAllowed = event.isAllDay
                ? event.startMin + MINUTES_PER_DAY
                : event.startMin + 15;
              if (nextEnd >= minAllowed) onUpdateBounds({ endMin: nextEnd });
            }}
            onCommitText={(txt) => {
              const parsed = parseIsoDateAndTimeToMin(
                txt,
                event.isAllDay ? "00:00" : endIso.timeHHMM,
              );
              if (parsed !== null) {
                const targetEnd = event.isAllDay ? parsed + MINUTES_PER_DAY : parsed;
                if (targetEnd > event.startMin) onUpdateBounds({ endMin: targetEnd });
              }
            }}
          />
          {!event.isAllDay && (
            <DarkDateTimeStepper
              kind="time"
              ariaLabel="Ora fine"
              value={endIso.timeHHMM}
              onStep={(quarters) => {
                onUpdateBounds({
                  endMin: Math.max(event.startMin + 15, event.endMin + quarters * 15),
                });
              }}
              onCommitText={(txt) => {
                const parsed = parseIsoDateAndTimeToMin(endIso.dateIso, txt);
                if (parsed !== null && parsed > event.startMin) {
                  onUpdateBounds({ endMin: parsed });
                }
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}
