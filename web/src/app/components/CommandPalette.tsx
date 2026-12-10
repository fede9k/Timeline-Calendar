import { type CSSProperties, type KeyboardEvent, useEffect, useMemo, useState } from "react";
import type { CalendarEvent, CalendarTrack, NleToolMode } from "../../domain/calendarModel";
import { buildCommandEntries } from "./commandPaletteEntries";
import { Icon } from "./Icon";

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly events: readonly CalendarEvent[];
  readonly tracks: readonly CalendarTrack[];
  readonly todayDayIndex: number;
  readonly onClose: () => void;
  readonly onFocusEvent: (event: CalendarEvent) => void;
  readonly onJumpToDayIndex: (dayIndex: number) => void;
  readonly onJumpToday: () => void;
  readonly onQuickCreateEvent: (title?: string) => void;
  readonly onCreateTrack: (name?: string) => void;
  readonly onSelectScalePreset: (spanMin: number) => void;
  readonly onSelectTool: (tool: NleToolMode) => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const { open, onClose } = props;
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const entries = useMemo(
    () => (open ? buildCommandEntries({ query, ...props }) : []),
    [open, props, query],
  );

  if (!open) return null;

  const safeIdx = entries.length === 0 ? 0 : Math.min(activeIndex, entries.length - 1);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown" && entries.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % entries.length);
    } else if (e.key === "ArrowUp" && entries.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + entries.length) % entries.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = entries[safeIdx];
      if (target !== undefined) {
        target.execute();
        onClose();
      }
    }
  };

  return (
    <div className="nle-cmd-backdrop" onMouseDown={onClose}>
      <div
        className="nle-cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="nle-cmd-header">
          <Icon name="search" size={16} />
          <input
            type="text"
            autoFocus
            className="nle-cmd-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Cerca evento, salta a data (2026-12-25 o 25/12), cambia scala..."
          />
          <kbd className="nle-kbd">ESC</kbd>
        </div>

        <div className="nle-cmd-list" role="listbox">
          {entries.length === 0 ? (
            <div className="nle-cmd-empty">Nessun comando o evento corrispondente.</div>
          ) : (
            entries.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === safeIdx}
                data-active={idx === safeIdx}
                className="nle-cmd-item"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  item.execute();
                  onClose();
                }}
              >
                <span className="nle-cmd-item-left">
                  {item.dotColor !== undefined ? (
                    <span
                      className="nle-color-dot"
                      style={{ "--dot-color": item.dotColor } as CSSProperties}
                    />
                  ) : (
                    item.icon !== undefined && <Icon name={item.icon} size={14} />
                  )}
                  <span className="nle-cmd-item-title">{item.title}</span>
                </span>
                <span className="nle-cmd-item-sub tabular-nums">
                  {item.subtitle}
                  {item.shortcut !== undefined ? `  [${item.shortcut}]` : ""}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="nle-cmd-footer">
          <span>Frecce per navigare • Invio per eseguire</span>
          <span className="tabular-nums">{entries.length} risultati</span>
        </div>
      </div>
    </div>
  );
}
