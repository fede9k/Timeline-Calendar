import { resolveTrackPalette } from "../../adapters/canvas/canvasTheme";
import type { CalendarEvent, CalendarTrack, NleToolMode } from "../../domain/calendarModel";
import {
  civilFromDays,
  dayIndexFromMin,
  daysFromCivil,
  formatDayRulerLabelItalian,
  formatEventTimeRangeItalian,
  formatIsoDate,
} from "../../domain/civilTime";
import { parseFlexibleDateQuery, ZOOM_PRESETS } from "../nleUiUtils";
import type { IconName } from "./Icon";

export interface CommandEntry {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly icon?: IconName;
  readonly dotColor?: string;
  readonly shortcut?: string;
  readonly execute: () => void;
}

export interface BuildCommandEntriesParams {
  readonly query: string;
  readonly events: readonly CalendarEvent[];
  readonly tracks: readonly CalendarTrack[];
  readonly todayDayIndex: number;
  readonly onFocusEvent: (event: CalendarEvent) => void;
  readonly onJumpToDayIndex: (dayIndex: number) => void;
  readonly onJumpToday: () => void;
  readonly onQuickCreateEvent: (title?: string) => void;
  readonly onCreateTrack: (name?: string) => void;
  readonly onSelectScalePreset: (spanMin: number) => void;
  readonly onSelectTool: (tool: NleToolMode) => void;
}

export function buildCommandEntries(p: BuildCommandEntriesParams): readonly CommandEntry[] {
  const q = p.query.trim();
  const qLower = q.toLowerCase();
  const trackMap = new Map(p.tracks.map((t) => [t.id, t]));
  const out: CommandEntry[] = [];

  const currentYear = civilFromDays(p.todayDayIndex).year;
  const parsedDate = parseFlexibleDateQuery(q, currentYear);
  if (parsedDate !== null) {
    const targetIdx = daysFromCivil(parsedDate.year, parsedDate.month, parsedDate.day);
    out.push({
      id: `jump-date-${targetIdx}`,
      title: `Salta alla data: ${formatDayRulerLabelItalian(targetIdx)} ${parsedDate.year}`,
      subtitle: formatIsoDate(parsedDate),
      icon: "calendar",
      execute: () => p.onJumpToDayIndex(targetIdx),
    });
  }

  if (q.length > 0) {
    out.push(
      {
        id: "create-ev-query",
        title: `Crea nuovo evento: «${q}»`,
        subtitle: "Nuovo evento (60 min)",
        icon: "plus",
        execute: () => p.onQuickCreateEvent(q),
      },
      {
        id: "create-tr-query",
        title: `Crea nuovo calendario: «${q}»`,
        subtitle: "Nuova traccia orizzontale",
        icon: "plus",
        execute: () => p.onCreateTrack(q),
      },
    );
  }

  const staticActions: readonly CommandEntry[] = [
    {
      id: "act-today",
      title: "Vai a Oggi",
      subtitle: "Navigazione",
      icon: "calendar",
      shortcut: "T",
      execute: p.onJumpToday,
    },
    {
      id: "act-new-ev",
      title: "Nuovo evento nella vista corrente",
      subtitle: "Azioni",
      icon: "plus",
      execute: () => p.onQuickCreateEvent(),
    },
    {
      id: "act-new-tr",
      title: "Aggiungi nuovo calendario / traccia",
      subtitle: "Tracce",
      icon: "plus",
      execute: () => p.onCreateTrack(),
    },
    {
      id: "tool-sel",
      title: "Strumento Selezione",
      subtitle: "Editing NLE",
      icon: "cursor",
      shortcut: "A",
      execute: () => p.onSelectTool("SELECT"),
    },
    {
      id: "tool-bld",
      title: "Strumento Lametta (Dividi)",
      subtitle: "Editing NLE",
      icon: "scissors",
      shortcut: "B",
      execute: () => p.onSelectTool("BLADE"),
    },
    {
      id: "tool-hnd",
      title: "Strumento Mano (Scorri)",
      subtitle: "Editing NLE",
      icon: "hand",
      shortcut: "H",
      execute: () => p.onSelectTool("HAND"),
    },
    ...ZOOM_PRESETS.map((z) => ({
      id: `zoom-${z.label}`,
      title: z.fullLabel,
      subtitle: "Zoom timeline",
      icon: "clock" as const,
      execute: () => p.onSelectScalePreset(z.spanMin),
    })),
  ];

  const matchedEvents = p.events
    .filter((ev) => {
      if (qLower.length === 0) return true;
      const trName = trackMap.get(ev.trackId)?.name.toLowerCase() ?? "";
      return (
        ev.title.toLowerCase().includes(qLower) ||
        ev.location.toLowerCase().includes(qLower) ||
        ev.description.toLowerCase().includes(qLower) ||
        trName.includes(qLower) ||
        ev.attendees.some((a) => a.toLowerCase().includes(qLower))
      );
    })
    .sort((a, b) => a.startMin - b.startMin)
    .slice(0, qLower.length === 0 ? 8 : 16)
    .map<CommandEntry>((ev) => {
      const tr = trackMap.get(ev.trackId);
      const rail = resolveTrackPalette(tr?.color ?? "#4C8BF5").rail;
      const dLabel = formatDayRulerLabelItalian(dayIndexFromMin(ev.startMin));
      const tLabel = formatEventTimeRangeItalian(ev.startMin, ev.endMin, ev.isAllDay);
      return {
        id: `ev-${ev.id}`,
        title: ev.title,
        subtitle: `${dLabel} • ${tLabel}`,
        dotColor: rail,
        execute: () => p.onFocusEvent(ev),
      };
    });

  const filteredActions = staticActions.filter(
    (a) =>
      qLower.length === 0 ||
      a.title.toLowerCase().includes(qLower) ||
      a.subtitle.toLowerCase().includes(qLower),
  );

  if (qLower.length > 0) {
    out.push(...matchedEvents, ...filteredActions);
  } else {
    out.push(...filteredActions.slice(0, 6), ...matchedEvents);
  }
  return out;
}
