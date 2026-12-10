import type { RefObject } from "react";
import type { CalendarEvent, CalendarTrack, RecurrenceFreq } from "../../domain/calendarModel";
import type { CalendarSessionAction } from "../../domain/calendarSession";
import { formatDurationBadgeItalian } from "../../domain/civilTime";
import { AttendeeChipField } from "./AttendeeChipField";
import { Icon } from "./Icon";
import { DarkRecurrenceDropdown, DarkTrackDropdown } from "./InspectorFields";
import { InspectorScheduleBounds } from "./InspectorScheduleBounds";

export interface EventInspectorProps {
  readonly event: CalendarEvent;
  readonly tracks: readonly CalendarTrack[];
  readonly titleInputRef: RefObject<HTMLInputElement | null>;
  readonly onDispatch: (action: CalendarSessionAction) => void;
}

export function EventInspector({ event, tracks, titleInputRef, onDispatch }: EventInspectorProps) {
  const durationMin = Math.max(15, event.endMin - event.startMin);

  const updatePatch = (
    patch: Extract<CalendarSessionAction, { readonly type: "UPDATE_EVENT" }>["patch"],
    coalesceKey?: string,
  ): void => {
    onDispatch({
      type: "UPDATE_EVENT",
      eventId: event.id,
      ...(coalesceKey !== undefined ? { coalesceKey } : {}),
      patch,
    });
  };

  return (
    <aside className="nle-inspector" aria-label="Ispettore evento">
      <div className="nle-field-group">
        <label className="nle-field-label" htmlFor="ev-title-input">
          Titolo evento
        </label>
        <input
          id="ev-title-input"
          ref={titleInputRef}
          type="text"
          className="nle-input nle-input-title"
          value={event.title}
          onChange={(e) => updatePatch({ title: e.target.value }, `title:${event.id}`)}
        />
      </div>

      <div className="nle-field-group">
        <span className="nle-field-label">Calendario / Traccia</span>
        <DarkTrackDropdown
          tracks={tracks}
          selectedTrackId={event.trackId}
          onSelect={(trackId) => updatePatch({ trackId })}
        />
      </div>

      <div className="nle-switch-card">
        <span
          className="nle-switch-label-wrap"
          onClick={() => updatePatch({ isAllDay: !event.isAllDay })}
        >
          <button
            type="button"
            role="switch"
            aria-checked={event.isAllDay}
            aria-label="Tutto il giorno"
            className="nle-switch"
            onClick={(e) => {
              e.stopPropagation();
              updatePatch({ isAllDay: !event.isAllDay });
            }}
          >
            <span className="nle-switch-thumb" />
          </button>
          <span>Tutto il giorno</span>
        </span>
        <span className="nle-duration-pill tabular-nums">
          {formatDurationBadgeItalian(event.endMin - event.startMin)}
        </span>
      </div>

      <InspectorScheduleBounds event={event} onUpdateBounds={(patch) => updatePatch(patch)} />

      <div className="nle-field-group">
        <span className="nle-field-label">Ricorrenza</span>
        <DarkRecurrenceDropdown
          value={event.recurrence}
          onChange={(recurrence: RecurrenceFreq) => updatePatch({ recurrence })}
        />
      </div>

      <div className="nle-field-group">
        <label className="nle-field-label" htmlFor="ev-location-input">
          <Icon name="pin" size={12} />
          <span>Luogo / Link chiamata</span>
        </label>
        <input
          id="ev-location-input"
          type="text"
          className="nle-input"
          value={event.location}
          placeholder="Aggiungi luogo o stanza..."
          onChange={(e) => updatePatch({ location: e.target.value }, `loc:${event.id}`)}
        />
      </div>

      <div className="nle-field-group">
        <span className="nle-field-label">
          <Icon name="users" size={12} />
          <span>Invitati</span>
        </span>
        <AttendeeChipField
          attendees={event.attendees}
          onChange={(attendees) => updatePatch({ attendees })}
        />
      </div>

      <div className="nle-field-group">
        <label className="nle-field-label" htmlFor="ev-desc-input">
          <Icon name="notes" size={12} />
          <span>Descrizione</span>
        </label>
        <textarea
          id="ev-desc-input"
          rows={3}
          className="nle-textarea"
          value={event.description}
          placeholder="Note o ordine del giorno..."
          onChange={(e) => updatePatch({ description: e.target.value }, `desc:${event.id}`)}
        />
      </div>

      <div className="nle-inspector-actions">
        <button
          type="button"
          className="nle-btn"
          onClick={() => onDispatch({ type: "DUPLICATE_EVENT", eventId: event.id })}
        >
          <Icon name="copy" size={14} />
          <span>Duplica</span>
        </button>
        {!event.isAllDay && durationMin >= 30 && (
          <button
            type="button"
            className="nle-btn"
            onClick={() => {
              const cutMin = Math.round((event.startMin + event.endMin) / 2);
              onDispatch({ type: "BLADE_SPLIT_EVENT", eventId: event.id, cutMin });
            }}
            title="Dividi l'evento in due blocchi uguali (Lametta)"
          >
            <Icon name="scissors" size={14} />
            <span>Dividi in 2</span>
          </button>
        )}
        <button
          type="button"
          className="nle-btn nle-btn-danger"
          onClick={() => onDispatch({ type: "DELETE_EVENT", eventId: event.id })}
        >
          <Icon name="trash" size={14} />
          <span>Elimina</span>
        </button>
      </div>
    </aside>
  );
}
