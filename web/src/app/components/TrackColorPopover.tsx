import {
  type CSSProperties,
  type FormEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { resolveTrackPalette, TRACK_PALETTES } from "../../adapters/canvas/canvasTheme";
import type { CalendarTrack } from "../../domain/calendarModel";
import { Icon } from "./Icon";

export function AddTrackPopoverForm({
  topPx,
  triggerRef,
  onAddTrack,
  onClose,
}: {
  readonly topPx: number;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly onAddTrack: (name: string) => void;
  readonly onClose: () => void;
}) {
  const [name, setName] = useState("");
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (formRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [onClose, triggerRef]);

  const handleSubmit = (e: FormEvent): void => {
    e.preventDefault();
    if (name.trim().length === 0) return;
    onAddTrack(name.trim());
    setName("");
    onClose();
  };

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className="nle-add-track-form"
      style={{ top: topPx }}
    >
      <input
        type="text"
        autoFocus
        className="nle-input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
        placeholder="Nome calendario..."
        aria-label="Nome nuovo calendario"
      />
      <button type="submit" className="nle-btn nle-btn-sm nle-btn-primary">
        Crea
      </button>
    </form>
  );
}

export function HiddenTracksTray({
  hiddenTracks,
  onToggleVisibility,
}: {
  readonly hiddenTracks: readonly CalendarTrack[];
  readonly onToggleVisibility: (trackId: string) => void;
}) {
  if (hiddenTracks.length === 0) return null;
  return (
    <div className="nle-hidden-tray">
      <div className="nle-section-tag tabular-nums">CALENDARI NASCOSTI ({hiddenTracks.length})</div>
      <div className="nle-hidden-tray-list">
        {hiddenTracks.map((t) => (
          <button
            key={t.id}
            type="button"
            className="nle-hidden-chip"
            onClick={() => onToggleVisibility(t.id)}
            title="Mostra di nuovo sulla timeline"
          >
            <span
              className="nle-color-dot"
              style={{ "--dot-color": resolveTrackPalette(t.color).rail } as CSSProperties}
            />
            <span>{t.name}</span>
            <Icon name="eye" size={12} />
          </button>
        ))}
      </div>
    </div>
  );
}

export interface PopoverAnchorBox {
  readonly top: number;
  readonly bottom: number;
  readonly right: number;
}

export interface TrackColorPopoverProps {
  readonly currentColorHex: string;
  readonly canDelete: boolean;
  readonly anchorBox: PopoverAnchorBox;
  readonly onSelectColor: (colorHex: string) => void;
  readonly onStartRename: () => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}

const POPOVER_WIDTH_PX = 196;
const ESTIMATED_POPOVER_HEIGHT_PX = 148;

export function TrackColorPopover({
  currentColorHex,
  canDelete,
  anchorBox,
  onSelectColor,
  onStartRename,
  onDelete,
  onClose,
}: TrackColorPopoverProps) {
  const popRef = useRef<HTMLDivElement | null>(null);
  const activePalette = resolveTrackPalette(currentColorHex);

  useEffect(() => {
    const onDocDown = (e: MouseEvent): void => {
      if (popRef.current !== null && !popRef.current.contains(e.target as Node)) {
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
    window.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKeyCapture, true);
    return () => {
      window.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKeyCapture, true);
    };
  }, [onClose]);

  const winH = typeof window !== "undefined" ? window.innerHeight : 800;
  const winW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const belowTop = anchorBox.bottom + 6;
  const topPx =
    belowTop + ESTIMATED_POPOVER_HEIGHT_PX > winH - 8
      ? Math.max(8, anchorBox.top - ESTIMATED_POPOVER_HEIGHT_PX - 6)
      : Math.max(8, belowTop);
  const leftPx = Math.max(
    8,
    Math.min(winW - POPOVER_WIDTH_PX - 8, anchorBox.right - POPOVER_WIDTH_PX),
  );

  return (
    <div
      ref={popRef}
      className="nle-color-popover"
      style={{ top: topPx, left: leftPx }}
      role="dialog"
      aria-label="Tinta calendario"
    >
      <div className="nle-color-popover-title">Tinta calibrata ({activePalette.labelIt})</div>
      <div className="nle-color-grid">
        {TRACK_PALETTES.map((opt) => {
          const selected = opt.id === activePalette.id;
          return (
            <button
              key={opt.id}
              type="button"
              className="nle-color-option"
              data-selected={selected}
              style={{ "--swatch-color": opt.rail } as CSSProperties}
              title={opt.labelIt}
              aria-label={opt.labelIt}
              onClick={() => {
                onSelectColor(opt.rail);
                onClose();
              }}
            >
              {selected && <Icon name="check" size={12} />}
            </button>
          );
        })}
      </div>
      <div className="nle-popover-footer">
        <button
          type="button"
          className="nle-btn nle-btn-sm"
          onClick={() => {
            onClose();
            onStartRename();
          }}
        >
          Rinomina
        </button>
        {canDelete && (
          <button
            type="button"
            className="nle-btn nle-btn-sm nle-btn-danger"
            onClick={() => {
              onClose();
              onDelete();
            }}
          >
            <Icon name="trash" size={12} />
            <span>Elimina</span>
          </button>
        )}
      </div>
    </div>
  );
}
