import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { resolveTrackPalette } from "../../adapters/canvas/canvasTheme";
import type { CalendarTrack, RecurrenceFreq } from "../../domain/calendarModel";
import { RECURRENCE_OPTIONS } from "../nleUiUtils";
import { Icon } from "./Icon";

function useDismissibleDropdown(
  open: boolean,
  rootRef: RefObject<HTMLDivElement | null>,
  onClose: () => void,
): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyCapture = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKeyCapture, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKeyCapture, true);
    };
  }, [onClose, open, rootRef]);
}

export function DarkTrackDropdown({
  tracks,
  selectedTrackId,
  onSelect,
}: {
  readonly tracks: readonly CalendarTrack[];
  readonly selectedTrackId: string;
  readonly onSelect: (trackId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const current = tracks.find((t) => t.id === selectedTrackId) ?? tracks[0];
  const currentRail = resolveTrackPalette(current?.color ?? "#4C8BF5").rail;

  useDismissibleDropdown(open, rootRef, () => setOpen(false));

  return (
    <div ref={rootRef} className="nle-dropdown">
      <button
        type="button"
        className="nle-dropdown-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="nle-dropdown-value">
          <span className="nle-color-dot" style={{ "--dot-color": currentRail } as CSSProperties} />
          <span>{current?.name ?? "Calendario"}</span>
        </span>
        <Icon name="chevron-down" size={14} />
      </button>
      {open && (
        <div className="nle-dropdown-menu" role="listbox" aria-label="Calendario / Traccia">
          {tracks.map((tr) => {
            const rail = resolveTrackPalette(tr.color).rail;
            const selected = tr.id === selectedTrackId;
            return (
              <button
                key={tr.id}
                type="button"
                role="option"
                aria-selected={selected}
                data-selected={selected}
                className="nle-dropdown-option"
                onClick={() => {
                  onSelect(tr.id);
                  setOpen(false);
                }}
              >
                <span className="nle-dropdown-value">
                  <span
                    className="nle-color-dot"
                    style={{ "--dot-color": rail } as CSSProperties}
                  />
                  <span>{tr.name}</span>
                </span>
                {selected && <Icon name="check" size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DarkRecurrenceDropdown({
  value,
  onChange,
}: {
  readonly value: RecurrenceFreq;
  readonly onChange: (next: RecurrenceFreq) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const currentLabel = RECURRENCE_OPTIONS.find((o) => o.value === value)?.label ?? "Non si ripete";

  useDismissibleDropdown(open, rootRef, () => setOpen(false));

  return (
    <div ref={rootRef} className="nle-dropdown">
      <button
        type="button"
        className="nle-dropdown-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="nle-dropdown-value">
          <Icon name="repeat" size={14} />
          <span>{currentLabel}</span>
        </span>
        <Icon name="chevron-down" size={14} />
      </button>
      {open && (
        <div className="nle-dropdown-menu" role="listbox" aria-label="Ricorrenza">
          {RECURRENCE_OPTIONS.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                data-selected={selected}
                className="nle-dropdown-option"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span>{opt.label}</span>
                {selected && <Icon name="check" size={14} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DarkDateTimeStepper({
  kind,
  value,
  ariaLabel,
  onCommitText,
  onStep,
}: {
  readonly kind: "date" | "time";
  readonly value: string;
  readonly ariaLabel: string;
  readonly onCommitText: (text: string) => string | null;
  readonly onStep: (deltaUnits: number) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commitOrRevert = (raw: string): void => {
    const normalized = onCommitText(raw);
    setDraft(normalized ?? value);
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      onStep(e.shiftKey && kind === "time" ? 4 : 1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      onStep(e.shiftKey && kind === "time" ? -4 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      commitOrRevert(draft);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setDraft(value);
      e.currentTarget.blur();
    }
  };

  return (
    <div
      className={`nle-stepper-field ${kind === "date" ? "nle-stepper-date" : "nle-stepper-time"}`}
    >
      <span className="nle-stepper-icon">
        <Icon name={kind === "date" ? "calendar" : "clock"} size={14} />
      </span>
      <input
        type="text"
        inputMode="numeric"
        className="nle-stepper-input tabular-nums"
        aria-label={ariaLabel}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => commitOrRevert(e.currentTarget.value)}
        onKeyDown={handleKeyDown}
      />
      <span className="nle-stepper-btns">
        <button
          type="button"
          className="nle-step-btn"
          onClick={() => onStep(-1)}
          title={kind === "date" ? "Giorno precedente (Freccia Giù)" : "-15 min (Freccia Giù)"}
          aria-label={kind === "date" ? "Giorno precedente" : "-15 minuti"}
        >
          <Icon name="chevron-down" size={12} />
        </button>
        <button
          type="button"
          className="nle-step-btn"
          onClick={() => onStep(1)}
          title={kind === "date" ? "Giorno successivo (Freccia Su)" : "+15 min (Freccia Su)"}
          aria-label={kind === "date" ? "Giorno successivo" : "+15 minuti"}
        >
          <Icon name="chevron-up" size={12} />
        </button>
      </span>
    </div>
  );
}
