import { parseCalendarIcs } from "./calendarIcs";
import {
  type CalendarEvent,
  type CalendarTrack,
  type NleToolMode,
  normalizeEventBounds,
  type RecurrenceFreq,
} from "./calendarModel";
import {
  DAYS_PER_WEEK,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  MINUTES_PER_WEEK,
  startOfWeekDayIndex,
} from "./civilTime";

export const MIN_VIEWPORT_SPAN_MIN = 3 * MINUTES_PER_HOUR; // 3 hours
export const MAX_VIEWPORT_SPAN_MIN = 45 * MINUTES_PER_DAY; // 45 days
const MAX_UNDO_HISTORY = 50;

export const TRACK_COLOR_PALETTE = [
  "#4C8BF5", // Cobalt
  "#8E6BF6", // Iris
  "#25B87A", // Emerald
  "#E5A429", // Amber
  "#E55381", // Rose
  "#1FB6D4", // Cyan
  "#EA6E34", // Tangerine
  "#8E96A4", // Graphite
] as const;

export interface CalendarDataSnapshot {
  readonly tracks: readonly CalendarTrack[];
  readonly events: readonly CalendarEvent[];
  readonly selectedEventId?: string | null;
}

export interface CalendarSessionState {
  readonly todayDayIndex: number;
  readonly nowEpochMin: number;
  readonly viewportStartMin: number;
  readonly viewportSpanMin: number;
  readonly activeTool: NleToolMode;
  readonly snapEnabled: boolean;
  readonly searchQuery: string;
  readonly selectedEventId: string | null;
  readonly tracks: readonly CalendarTrack[];
  readonly events: readonly CalendarEvent[];
  readonly past: readonly CalendarDataSnapshot[];
  readonly future: readonly CalendarDataSnapshot[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly lastImportNotice: string | null;
  readonly lastCoalesceKey?: string | null;
}

export type CalendarSessionAction =
  | { readonly type: "SET_TOOL"; readonly tool: NleToolMode }
  | { readonly type: "TOGGLE_SNAP" }
  | { readonly type: "SET_SEARCH_QUERY"; readonly query: string }
  | { readonly type: "SELECT_EVENT"; readonly eventId: string | null }
  | {
      readonly type: "SET_VIEWPORT";
      readonly viewportStartMin: number;
      readonly viewportSpanMin: number;
    }
  | { readonly type: "PAN_VIEWPORT"; readonly deltaMin: number }
  | {
      readonly type: "ZOOM_AT_RATIO";
      readonly factor: number;
      readonly anchorRatio: number;
    }
  | { readonly type: "JUMP_TODAY"; readonly nowEpochMin?: number }
  | { readonly type: "TICK_NOW"; readonly todayDayIndex: number; readonly nowEpochMin: number }
  | { readonly type: "CAPTURE_UNDO_CHECKPOINT" }
  | { readonly type: "DISCARD_LAST_CHECKPOINT_IF_UNCHANGED" }
  | {
      readonly type: "LIVE_MOVE_OR_TRIM_EVENT";
      readonly eventId: string;
      readonly startMin: number;
      readonly endMin: number;
      readonly trackId?: string;
      readonly isAllDay?: boolean;
    }
  | {
      readonly type: "CREATE_EVENT";
      readonly id?: string;
      readonly trackId: string;
      readonly title: string;
      readonly startMin: number;
      readonly endMin: number;
      readonly isAllDay: boolean;
      readonly location?: string;
      readonly description?: string;
      readonly recurrence?: RecurrenceFreq;
      readonly attendees?: readonly string[];
      readonly selectAfterCreate?: boolean;
    }
  | {
      readonly type: "UPDATE_EVENT";
      readonly eventId: string;
      readonly coalesceKey?: string;
      readonly patch: Partial<
        Pick<
          CalendarEvent,
          | "trackId"
          | "title"
          | "startMin"
          | "endMin"
          | "isAllDay"
          | "location"
          | "description"
          | "recurrence"
          | "attendees"
        >
      >;
    }
  | { readonly type: "DELETE_EVENT"; readonly eventId: string }
  | { readonly type: "DUPLICATE_EVENT"; readonly eventId: string; readonly newId?: string }
  | {
      readonly type: "BLADE_SPLIT_EVENT";
      readonly eventId: string;
      readonly cutMin: number;
      readonly secondId?: string;
    }
  | {
      readonly type: "ADD_TRACK";
      readonly id?: string;
      readonly name: string;
      readonly color?: string;
    }
  | { readonly type: "TOGGLE_TRACK_VISIBILITY"; readonly trackId: string }
  | { readonly type: "CYCLE_TRACK_COLOR"; readonly trackId: string }
  | { readonly type: "SET_TRACK_COLOR"; readonly trackId: string; readonly color: string }
  | { readonly type: "RENAME_TRACK"; readonly trackId: string; readonly name: string }
  | { readonly type: "DELETE_TRACK"; readonly trackId: string }
  | {
      readonly type: "IMPORT_ICS";
      readonly rawIcs: string;
      readonly targetTrackId?: string;
    }
  | {
      readonly type: "HYDRATE_REMOTE_SNAPSHOT";
      readonly tracks: readonly CalendarTrack[];
      readonly events: readonly CalendarEvent[];
    }
  | { readonly type: "UNDO" }
  | { readonly type: "REDO" };

export function clampViewportSpan(spanMin: number): number {
  return Math.max(MIN_VIEWPORT_SPAN_MIN, Math.min(MAX_VIEWPORT_SPAN_MIN, Math.round(spanMin)));
}

export function adaptiveSnapStepMin(viewportSpanMin: number): number {
  if (viewportSpanMin <= 8 * MINUTES_PER_HOUR) {
    return 5;
  }
  if (viewportSpanMin <= 4 * MINUTES_PER_DAY) {
    return 15;
  }
  if (viewportSpanMin <= 10 * MINUTES_PER_DAY) {
    return 30;
  }
  return 60;
}

export function buildDefaultCalendarsAndEvents(todayDayIndex: number): CalendarDataSnapshot {
  const weekMon = startOfWeekDayIndex(todayDayIndex);
  const d = (dayOffset: number, hour: number, minute: number = 0): number =>
    (weekMon + dayOffset) * MINUTES_PER_DAY + hour * MINUTES_PER_HOUR + minute;

  const tracks: readonly CalendarTrack[] = [
    {
      id: "cal-work",
      name: "Lavoro & Riunioni",
      color: "#4C8BF5",
      visible: true,
      sortOrder: 0,
    },
    {
      id: "cal-projects",
      name: "Progetti & Sviluppo",
      color: "#8E6BF6",
      visible: true,
      sortOrder: 1,
    },
    {
      id: "cal-personal",
      name: "Personale",
      color: "#25B87A",
      visible: true,
      sortOrder: 2,
    },
    {
      id: "cal-deadlines",
      name: "Scadenze & Trasferte",
      color: "#E5A429",
      visible: true,
      sortOrder: 3,
    },
  ];

  const events: readonly CalendarEvent[] = [
    {
      id: "ev-allday-sprint",
      uid: "ev-allday-sprint@timeline-calendar.local",
      trackId: "cal-projects",
      title: "Settimana Rilascio v1.0",
      startMin: (weekMon + 0) * MINUTES_PER_DAY,
      endMin: (weekMon + 3) * MINUTES_PER_DAY,
      isAllDay: true,
      location: "",
      description: "Finestra di stabilizzazione e rilascio produzione.",
      recurrence: "NONE",
      attendees: [],
    },
    {
      id: "ev-allday-conf",
      uid: "ev-allday-conf@timeline-calendar.local",
      trackId: "cal-deadlines",
      title: "Workshop Clienti Milano",
      startMin: (weekMon + 4) * MINUTES_PER_DAY,
      endMin: (weekMon + 5) * MINUTES_PER_DAY,
      isAllDay: true,
      location: "Milano Centrale",
      description: "Giornata intera presso sede cliente.",
      recurrence: "NONE",
      attendees: ["team@azienda.it"],
    },
    // Monday
    {
      id: "ev-mon-standup",
      uid: "ev-mon-standup@timeline-calendar.local",
      trackId: "cal-work",
      title: "Allineamento Settimanale Team",
      startMin: d(0, 9, 30),
      endMin: d(0, 10, 30),
      isAllDay: false,
      location: "Sala Nord / Meet",
      description: "Priorità operative della settimana.",
      recurrence: "WEEKLY",
      attendees: ["marco@azienda.it", "elena@azienda.it"],
    },
    {
      id: "ev-mon-arch",
      uid: "ev-mon-arch@timeline-calendar.local",
      trackId: "cal-projects",
      title: "Design Architettura Multi-Traccia",
      startMin: d(0, 11, 0),
      endMin: d(0, 13, 0),
      isAllDay: false,
      location: "Studio",
      description: "Revisione motore grafico timeline orizzontale.",
      recurrence: "NONE",
      attendees: [],
    },
    {
      id: "ev-mon-sport",
      uid: "ev-mon-sport@timeline-calendar.local",
      trackId: "cal-personal",
      title: "Allenamento Piscina",
      startMin: d(0, 18, 30),
      endMin: d(0, 19, 45),
      isAllDay: false,
      location: "Centro Sportivo",
      description: "",
      recurrence: "NONE",
      attendees: [],
    },
    // Tuesday (with intentional overlap on Lavoro to showcase automatic FCPX sub-lanes!)
    {
      id: "ev-tue-client",
      uid: "ev-tue-client@timeline-calendar.local",
      trackId: "cal-work",
      title: "Call Avanzamento Partner",
      startMin: d(1, 10, 0),
      endMin: d(1, 11, 30),
      isAllDay: false,
      location: "Google Meet",
      description: "Verifica contratti e tempistiche Q1.",
      recurrence: "NONE",
      attendees: ["partner@cliente.it"],
    },
    {
      id: "ev-tue-overlap-1on1",
      uid: "ev-tue-overlap-1on1@timeline-calendar.local",
      trackId: "cal-work",
      title: "1:1 Prodotto & UX",
      startMin: d(1, 10, 45),
      endMin: d(1, 12, 0),
      isAllDay: false,
      location: "Sala Vetro",
      description: "Sovrapposizione gestita su sotto-corsia automatica.",
      recurrence: "NONE",
      attendees: ["giulia@azienda.it"],
    },
    {
      id: "ev-tue-dev",
      uid: "ev-tue-dev@timeline-calendar.local",
      trackId: "cal-projects",
      title: "Sviluppo Motore RFC 5545 & Sync",
      startMin: d(1, 14, 0),
      endMin: d(1, 17, 0),
      isAllDay: false,
      location: "",
      description: "Import/export .ics e persistenza cifrata.",
      recurrence: "NONE",
      attendees: [],
    },
    // Wednesday
    {
      id: "ev-wed-review",
      uid: "ev-wed-review@timeline-calendar.local",
      trackId: "cal-work",
      title: "Revisione Budget Trimestrale",
      startMin: d(2, 9, 30),
      endMin: d(2, 11, 0),
      isAllDay: false,
      location: "Direzione",
      description: "",
      recurrence: "NONE",
      attendees: ["amministrazione@azienda.it"],
    },
    {
      id: "ev-wed-lunch",
      uid: "ev-wed-lunch@timeline-calendar.local",
      trackId: "cal-personal",
      title: "Pranzo con Alessandro",
      startMin: d(2, 12, 45),
      endMin: d(2, 14, 0),
      isAllDay: false,
      location: "Osteria del Centro",
      description: "",
      recurrence: "NONE",
      attendees: [],
    },
    {
      id: "ev-wed-deadline",
      uid: "ev-wed-deadline@timeline-calendar.local",
      trackId: "cal-deadlines",
      title: "Consegna Build Candidata",
      startMin: d(2, 16, 0),
      endMin: d(2, 17, 30),
      isAllDay: false,
      location: "Gitea CI",
      description: "Tag versione e verifica pacchetti.",
      recurrence: "NONE",
      attendees: [],
    },
    // Thursday (Today when running on Thu Dec 10!)
    {
      id: "ev-thu-design",
      uid: "ev-thu-design@timeline-calendar.local",
      trackId: "cal-projects",
      title: "Sessione Live Timeline Orizzontale",
      startMin: d(3, 10, 0),
      endMin: d(3, 12, 30),
      isAllDay: false,
      location: "Sala Editing",
      description: "Verifica fluidità zoom, trim e multi-traccia.",
      recurrence: "NONE",
      attendees: ["design@azienda.it"],
    },
    {
      id: "ev-thu-call",
      uid: "ev-thu-call@timeline-calendar.local",
      trackId: "cal-work",
      title: "Allineamento Commerciale",
      startMin: d(3, 15, 0),
      endMin: d(3, 16, 30),
      isAllDay: false,
      location: "Zoom",
      description: "Licenze enterprise e roadmap cloud-agnostic.",
      recurrence: "NONE",
      attendees: ["vendite@azienda.it"],
    },
    {
      id: "ev-thu-dinner",
      uid: "ev-thu-dinner@timeline-calendar.local",
      trackId: "cal-personal",
      title: "Cena Famiglia",
      startMin: d(3, 20, 0),
      endMin: d(3, 22, 0),
      isAllDay: false,
      location: "Casa",
      description: "",
      recurrence: "NONE",
      attendees: [],
    },
    // Friday
    {
      id: "ev-fri-travel",
      uid: "ev-fri-travel@timeline-calendar.local",
      trackId: "cal-deadlines",
      title: "Treno Alta Velocità A/R",
      startMin: d(4, 8, 0),
      endMin: d(4, 9, 30),
      isAllDay: false,
      location: "Stazione Centrale",
      description: "Carrozza 4, posto 12A.",
      recurrence: "NONE",
      attendees: [],
    },
    {
      id: "ev-fri-demo",
      uid: "ev-fri-demo@timeline-calendar.local",
      trackId: "cal-work",
      title: "Demo Finale & Retrospettiva",
      startMin: d(4, 14, 30),
      endMin: d(4, 16, 30),
      isAllDay: false,
      location: "Auditorium Cliente",
      description: "",
      recurrence: "NONE",
      attendees: ["stakeholder@cliente.it"],
    },
    // Saturday
    {
      id: "ev-sat-trip",
      uid: "ev-sat-trip@timeline-calendar.local",
      trackId: "cal-personal",
      title: "Escursione Fuori Porta",
      startMin: d(5, 9, 30),
      endMin: d(5, 15, 0),
      isAllDay: false,
      location: "Lago di Como",
      description: "",
      recurrence: "NONE",
      attendees: [],
    },
  ];

  return { tracks, events };
}

export interface CreateCalendarSessionParams {
  readonly todayDayIndex: number;
  readonly nowEpochMin: number;
  readonly viewportStartMin?: number;
  readonly viewportSpanMin?: number;
  readonly tracks?: readonly CalendarTrack[];
  readonly events?: readonly CalendarEvent[];
}

export function createCalendarSession(params: CreateCalendarSessionParams): CalendarSessionState {
  const seed =
    params.tracks !== undefined && params.events !== undefined
      ? { tracks: params.tracks, events: params.events }
      : buildDefaultCalendarsAndEvents(params.todayDayIndex);

  const weekStartMin = startOfWeekDayIndex(params.todayDayIndex) * MINUTES_PER_DAY;
  const viewportSpanMin = clampViewportSpan(params.viewportSpanMin ?? MINUTES_PER_WEEK);
  const viewportStartMin = Math.round(params.viewportStartMin ?? weekStartMin);

  return {
    todayDayIndex: params.todayDayIndex,
    nowEpochMin: params.nowEpochMin,
    viewportStartMin,
    viewportSpanMin,
    activeTool: "SELECT",
    snapEnabled: true,
    searchQuery: "",
    selectedEventId: null,
    tracks: seed.tracks,
    events: seed.events,
    past: [],
    future: [],
    canUndo: false,
    canRedo: false,
    lastImportNotice: null,
  };
}

export function applyCalendarAction(
  state: CalendarSessionState,
  action: CalendarSessionAction,
): CalendarSessionState {
  switch (action.type) {
    case "SET_TOOL": {
      if (state.activeTool === action.tool) {
        return state;
      }
      return { ...state, activeTool: action.tool };
    }
    case "TOGGLE_SNAP": {
      return { ...state, snapEnabled: !state.snapEnabled };
    }
    case "SET_SEARCH_QUERY": {
      return { ...state, searchQuery: action.query };
    }
    case "SELECT_EVENT": {
      if (state.selectedEventId === action.eventId) {
        return state;
      }
      return { ...state, selectedEventId: action.eventId };
    }
    case "SET_VIEWPORT": {
      const nextSpan = clampViewportSpan(action.viewportSpanMin);
      const nextStart = Math.round(action.viewportStartMin);
      if (nextStart === state.viewportStartMin && nextSpan === state.viewportSpanMin) {
        return state;
      }
      return {
        ...state,
        viewportStartMin: nextStart,
        viewportSpanMin: nextSpan,
      };
    }
    case "PAN_VIEWPORT": {
      const delta = Math.round(action.deltaMin);
      if (delta === 0) {
        return state;
      }
      return {
        ...state,
        viewportStartMin: state.viewportStartMin + delta,
      };
    }
    case "ZOOM_AT_RATIO": {
      const safeRatio = Math.max(0, Math.min(1, action.anchorRatio));
      const anchorMin = state.viewportStartMin + state.viewportSpanMin * safeRatio;
      const nextSpan = clampViewportSpan(state.viewportSpanMin * action.factor);
      const nextStart = Math.round(anchorMin - nextSpan * safeRatio);
      return {
        ...state,
        viewportStartMin: nextStart,
        viewportSpanMin: nextSpan,
      };
    }
    case "JUMP_TODAY": {
      const nowMin = action.nowEpochMin ?? state.nowEpochMin;
      let nextStart: number;
      if (
        state.viewportSpanMin >= 6 * MINUTES_PER_DAY &&
        state.viewportSpanMin <= 8 * MINUTES_PER_DAY
      ) {
        nextStart = startOfWeekDayIndex(Math.floor(nowMin / MINUTES_PER_DAY)) * MINUTES_PER_DAY;
      } else if (state.viewportSpanMin === MINUTES_PER_DAY) {
        nextStart = Math.floor(nowMin / MINUTES_PER_DAY) * MINUTES_PER_DAY;
      } else {
        nextStart = Math.round(nowMin - state.viewportSpanMin * 0.35);
      }
      return {
        ...state,
        nowEpochMin: nowMin,
        todayDayIndex: Math.floor(nowMin / MINUTES_PER_DAY),
        viewportStartMin: nextStart,
      };
    }
    case "TICK_NOW": {
      if (
        state.todayDayIndex === action.todayDayIndex &&
        state.nowEpochMin === action.nowEpochMin
      ) {
        return state;
      }
      return {
        ...state,
        todayDayIndex: action.todayDayIndex,
        nowEpochMin: action.nowEpochMin,
      };
    }
    case "CAPTURE_UNDO_CHECKPOINT": {
      const nextPast = [
        ...state.past,
        { tracks: state.tracks, events: state.events, selectedEventId: state.selectedEventId },
      ].slice(-MAX_UNDO_HISTORY);
      return {
        ...state,
        past: nextPast,
        future: [],
        canUndo: nextPast.length > 0,
        canRedo: false,
        lastCoalesceKey: null,
      };
    }
    case "DISCARD_LAST_CHECKPOINT_IF_UNCHANGED": {
      const last = state.past[state.past.length - 1];
      if (last === undefined) {
        return state;
      }
      if (last.tracks === state.tracks && last.events === state.events) {
        const trimmed = state.past.slice(0, -1);
        return {
          ...state,
          past: trimmed,
          canUndo: trimmed.length > 0,
        };
      }
      return state;
    }
    case "LIVE_MOVE_OR_TRIM_EVENT": {
      const target = state.events.find((ev) => ev.id === action.eventId);
      if (target === undefined || target.sourceReadonly) {
        return state;
      }
      const nextIsAllDay = action.isAllDay ?? target.isAllDay;
      const bounds = normalizeEventBounds(action.startMin, action.endMin, nextIsAllDay);
      const nextTrackId = action.trackId ?? target.trackId;
      if (
        bounds.startMin === target.startMin &&
        bounds.endMin === target.endMin &&
        nextTrackId === target.trackId &&
        nextIsAllDay === target.isAllDay
      ) {
        return state;
      }
      const nextEvents = state.events.map((ev) =>
        ev.id === action.eventId
          ? {
              ...ev,
              trackId: nextTrackId,
              isAllDay: nextIsAllDay,
              startMin: bounds.startMin,
              endMin: bounds.endMin,
            }
          : ev,
      );
      return {
        ...state,
        events: nextEvents,
      };
    }
    case "CREATE_EVENT": {
      const fallbackTrackId = state.tracks[0]?.id ?? "cal-work";
      const trackExists = state.tracks.some((t) => t.id === action.trackId);
      const trackId = trackExists ? action.trackId : fallbackTrackId;
      const bounds = normalizeEventBounds(action.startMin, action.endMin, action.isAllDay);
      const id =
        action.id !== undefined && action.id.trim().length > 0
          ? allocateUniqueEventId(action.id.trim(), state.events)
          : allocateUniqueEventId(`ev-${bounds.startMin}`, state.events);
      const cleanTitle = action.title.trim() || "Nuovo evento";

      const newEvent: CalendarEvent = {
        id,
        uid: `${id}@timeline-calendar.local`,
        trackId,
        title: cleanTitle,
        startMin: bounds.startMin,
        endMin: bounds.endMin,
        isAllDay: action.isAllDay,
        location: (action.location ?? "").trim(),
        description: (action.description ?? "").trim(),
        recurrence: action.recurrence ?? "NONE",
        attendees: action.attendees ?? [],
      };

      return pushUndoMutation(state, {
        tracks: state.tracks,
        events: [...state.events, newEvent],
        selectedEventId: action.selectAfterCreate === false ? state.selectedEventId : newEvent.id,
      });
    }
    case "UPDATE_EVENT": {
      const existing = state.events.find((ev) => ev.id === action.eventId);
      if (existing === undefined) {
        return state;
      }
      const nextIsAllDay = action.patch.isAllDay ?? existing.isAllDay;
      const rawStart = action.patch.startMin ?? existing.startMin;
      const rawEnd =
        action.patch.endMin ??
        (action.patch.isAllDay === true && !existing.isAllDay
          ? rawStart + MINUTES_PER_DAY
          : action.patch.isAllDay === false && existing.isAllDay
            ? rawStart + 9 * MINUTES_PER_HOUR + 60
            : existing.endMin);
      const adjustedStart =
        action.patch.isAllDay === false && existing.isAllDay && action.patch.startMin === undefined
          ? existing.startMin + 9 * MINUTES_PER_HOUR
          : rawStart;
      const bounds = normalizeEventBounds(adjustedStart, rawEnd, nextIsAllDay);

      const updated: CalendarEvent = {
        ...existing,
        ...(action.patch.trackId !== undefined ? { trackId: action.patch.trackId } : {}),
        ...(action.patch.title !== undefined ? { title: action.patch.title } : {}),
        ...(action.patch.location !== undefined ? { location: action.patch.location } : {}),
        ...(action.patch.description !== undefined
          ? { description: action.patch.description }
          : {}),
        ...(action.patch.recurrence !== undefined ? { recurrence: action.patch.recurrence } : {}),
        ...(action.patch.attendees !== undefined ? { attendees: action.patch.attendees } : {}),
        isAllDay: nextIsAllDay,
        startMin: bounds.startMin,
        endMin: bounds.endMin,
      };

      if (
        action.coalesceKey !== undefined &&
        action.coalesceKey.length > 0 &&
        state.lastCoalesceKey === action.coalesceKey
      ) {
        return {
          ...state,
          events: state.events.map((ev) => (ev.id === action.eventId ? updated : ev)),
        };
      }

      const pushed = pushUndoMutation(state, {
        tracks: state.tracks,
        events: state.events.map((ev) => (ev.id === action.eventId ? updated : ev)),
      });
      return {
        ...pushed,
        lastCoalesceKey: action.coalesceKey ?? null,
      };
    }
    case "DELETE_EVENT": {
      if (!state.events.some((ev) => ev.id === action.eventId)) {
        return state;
      }
      return pushUndoMutation(state, {
        tracks: state.tracks,
        events: state.events.filter((ev) => ev.id !== action.eventId),
        selectedEventId: state.selectedEventId === action.eventId ? null : state.selectedEventId,
      });
    }
    case "DUPLICATE_EVENT": {
      const src = state.events.find((ev) => ev.id === action.eventId);
      if (src === undefined) {
        return state;
      }
      const dur = Math.max(15, src.endMin - src.startMin);
      const id = allocateUniqueEventId(action.newId ?? `${src.id}-copy`, state.events);
      const copy: CalendarEvent = {
        ...src,
        id,
        uid: `${id}@timeline-calendar.local`,
        title: `${src.title} (Copia)`,
        startMin: src.endMin,
        endMin: src.endMin + dur,
      };
      return pushUndoMutation(state, {
        tracks: state.tracks,
        events: [...state.events, copy],
        selectedEventId: copy.id,
      });
    }
    case "BLADE_SPLIT_EVENT": {
      const target = state.events.find((ev) => ev.id === action.eventId);
      if (target === undefined || target.isAllDay || target.sourceReadonly) {
        return state;
      }
      const cut = Math.round(action.cutMin);
      if (cut < target.startMin + 15 || cut > target.endMin - 15) {
        return state;
      }
      const firstHalf: CalendarEvent = {
        ...target,
        endMin: cut,
      };
      const secondId = allocateUniqueEventId(action.secondId ?? `${target.id}-part2`, state.events);
      const secondHalf: CalendarEvent = {
        ...target,
        id: secondId,
        uid: `${secondId}@timeline-calendar.local`,
        title: `${target.title} (2)`,
        startMin: cut,
        endMin: target.endMin,
      };
      const nextEvents: CalendarEvent[] = [];
      for (const ev of state.events) {
        if (ev.id === target.id) {
          nextEvents.push(firstHalf, secondHalf);
        } else {
          nextEvents.push(ev);
        }
      }
      return pushUndoMutation(state, {
        tracks: state.tracks,
        events: nextEvents,
        selectedEventId: secondHalf.id,
      });
    }
    case "ADD_TRACK": {
      const cleanName = action.name.trim();
      if (cleanName.length === 0) {
        return state;
      }
      const slug = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const baseId = action.id ?? `cal-${slug || "track"}`;
      const existingIds = new Set(state.tracks.map((t) => t.id));
      let uniqueId = baseId;
      let seq = 2;
      while (existingIds.has(uniqueId)) {
        uniqueId = `${baseId}-${seq}`;
        seq += 1;
      }
      const color =
        action.color ??
        TRACK_COLOR_PALETTE[state.tracks.length % TRACK_COLOR_PALETTE.length] ??
        "#4C8BF5";
      const newTrack: CalendarTrack = {
        id: uniqueId,
        name: cleanName,
        color,
        visible: true,
        sortOrder: state.tracks.length,
      };
      return pushUndoMutation(state, {
        tracks: [...state.tracks, newTrack],
        events: state.events,
      });
    }
    case "TOGGLE_TRACK_VISIBILITY": {
      const nextTracks = state.tracks.map((t) =>
        t.id === action.trackId ? { ...t, visible: !t.visible } : t,
      );
      return {
        ...state,
        tracks: nextTracks,
      };
    }
    case "CYCLE_TRACK_COLOR": {
      const nextTracks = state.tracks.map((t) => {
        if (t.id !== action.trackId) {
          return t;
        }
        const idx = TRACK_COLOR_PALETTE.findIndex((c) => c.toLowerCase() === t.color.toLowerCase());
        const nextColor = TRACK_COLOR_PALETTE[(idx + 1) % TRACK_COLOR_PALETTE.length] ?? "#4C8BF5";
        return { ...t, color: nextColor };
      });
      return pushUndoMutation(state, {
        tracks: nextTracks,
        events: state.events,
      });
    }
    case "SET_TRACK_COLOR": {
      const normalized = action.color.trim();
      if (!/^#[0-9A-Fa-f]{6}$/.test(normalized)) {
        return state;
      }
      const target = state.tracks.find((t) => t.id === action.trackId);
      if (target === undefined || target.color.toLowerCase() === normalized.toLowerCase()) {
        return state;
      }
      return pushUndoMutation(state, {
        tracks: state.tracks.map((t) =>
          t.id === action.trackId ? { ...t, color: normalized } : t,
        ),
        events: state.events,
      });
    }
    case "RENAME_TRACK": {
      const clean = action.name.trim();
      if (clean.length === 0) {
        return state;
      }
      return pushUndoMutation(state, {
        tracks: state.tracks.map((t) => (t.id === action.trackId ? { ...t, name: clean } : t)),
        events: state.events,
      });
    }
    case "DELETE_TRACK": {
      if (state.tracks.length <= 1) {
        return state;
      }
      const remainingTracks = state.tracks.filter((t) => t.id !== action.trackId);
      if (remainingTracks.length === state.tracks.length) {
        return state;
      }
      const remainingEvents = state.events.filter((ev) => ev.trackId !== action.trackId);
      const nextSelected = remainingEvents.some((ev) => ev.id === state.selectedEventId)
        ? state.selectedEventId
        : null;
      return pushUndoMutation(state, {
        tracks: remainingTracks,
        events: remainingEvents,
        selectedEventId: nextSelected,
      });
    }
    case "IMPORT_ICS": {
      const defaultTrackId =
        action.targetTrackId ??
        state.tracks.find((t) => t.visible)?.id ??
        state.tracks[0]?.id ??
        "cal-work";
      const parsed = parseCalendarIcs(action.rawIcs, defaultTrackId, state.tracks);
      if (parsed.events.length === 0) {
        return {
          ...state,
          lastImportNotice:
            parsed.warnings[0] ?? "Nessun evento VEVENT valido trovato nel file .ics.",
        };
      }

      const byUid = new Map<string, CalendarEvent>();
      for (const ev of state.events) {
        byUid.set(ev.uid, ev);
      }
      const mergedEvents = [...state.events];
      let importedCount = 0;

      for (const incoming of parsed.events) {
        const existing = byUid.get(incoming.uid);
        if (existing !== undefined) {
          const idx = mergedEvents.findIndex((e) => e.id === existing.id);
          if (idx >= 0) {
            mergedEvents[idx] = { ...incoming, id: existing.id, trackId: existing.trackId };
            importedCount += 1;
          }
        } else {
          const uniqueId = allocateUniqueEventId(incoming.id, mergedEvents);
          mergedEvents.push({ ...incoming, id: uniqueId });
          byUid.set(incoming.uid, incoming);
          importedCount += 1;
        }
      }

      const firstImported = parsed.events[0];
      const nextViewportStart =
        firstImported !== undefined
          ? Math.round(firstImported.startMin - DAYS_PER_WEEK * 60)
          : state.viewportStartMin;

      const mutated = pushUndoMutation(state, {
        tracks: state.tracks,
        events: mergedEvents,
      });
      return {
        ...mutated,
        viewportStartMin: nextViewportStart,
        lastImportNotice: `Importati ${importedCount} eventi RFC 5545 (.ics).`,
      };
    }
    case "HYDRATE_REMOTE_SNAPSHOT": {
      if (action.tracks.length === 0) {
        return state;
      }
      return {
        ...state,
        tracks: action.tracks,
        events: action.events,
        lastCoalesceKey: null,
      };
    }
    case "UNDO": {
      const prev = state.past[state.past.length - 1];
      if (prev === undefined) {
        return state;
      }
      const nextPast = state.past.slice(0, -1);
      const nextFuture = [
        { tracks: state.tracks, events: state.events, selectedEventId: state.selectedEventId },
        ...state.future,
      ].slice(0, MAX_UNDO_HISTORY);
      const candidateSelected =
        prev.selectedEventId !== undefined ? prev.selectedEventId : state.selectedEventId;
      const keepSelected = prev.events.some((e) => e.id === candidateSelected)
        ? candidateSelected
        : null;
      return {
        ...state,
        tracks: prev.tracks,
        events: prev.events,
        selectedEventId: keepSelected,
        past: nextPast,
        future: nextFuture,
        canUndo: nextPast.length > 0,
        canRedo: true,
        lastCoalesceKey: null,
      };
    }
    case "REDO": {
      const next = state.future[0];
      if (next === undefined) {
        return state;
      }
      const nextFuture = state.future.slice(1);
      const nextPast = [
        ...state.past,
        { tracks: state.tracks, events: state.events, selectedEventId: state.selectedEventId },
      ].slice(-MAX_UNDO_HISTORY);
      const candidateSelected =
        next.selectedEventId !== undefined ? next.selectedEventId : state.selectedEventId;
      const keepSelected = next.events.some((e) => e.id === candidateSelected)
        ? candidateSelected
        : null;
      return {
        ...state,
        tracks: next.tracks,
        events: next.events,
        selectedEventId: keepSelected,
        past: nextPast,
        future: nextFuture,
        canUndo: true,
        canRedo: nextFuture.length > 0,
        lastCoalesceKey: null,
      };
    }
  }
}

function pushUndoMutation(
  state: CalendarSessionState,
  next: {
    readonly tracks: readonly CalendarTrack[];
    readonly events: readonly CalendarEvent[];
    readonly selectedEventId?: string | null;
  },
): CalendarSessionState {
  const nextPast = [
    ...state.past,
    { tracks: state.tracks, events: state.events, selectedEventId: state.selectedEventId },
  ].slice(-MAX_UNDO_HISTORY);
  return {
    ...state,
    tracks: next.tracks,
    events: next.events,
    selectedEventId:
      next.selectedEventId !== undefined ? next.selectedEventId : state.selectedEventId,
    past: nextPast,
    future: [],
    canUndo: nextPast.length > 0,
    canRedo: false,
    lastCoalesceKey: null,
  };
}

function allocateUniqueEventId(base: string, existing: readonly CalendarEvent[]): string {
  const ids = new Set(existing.map((e) => e.id));
  if (!ids.has(base)) {
    return base;
  }
  let seq = 2;
  while (ids.has(`${base}-${seq}`)) {
    seq += 1;
  }
  return `${base}-${seq}`;
}
