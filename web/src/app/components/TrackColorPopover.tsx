import { type CSSProperties, useEffect, useRef } from "react";
import { resolveTrackPalette, TRACK_PALETTES } from "../../adapters/canvas/canvasTheme";
import { Icon } from "./Icon";

export interface TrackColorPopoverProps {
  readonly currentColorHex: string;
  readonly canDelete: boolean;
  readonly onSelectColor: (colorHex: string) => void;
  readonly onStartRename: () => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}

export function TrackColorPopover({
  currentColorHex,
  canDelete,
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
    window.addEventListener("mousedown", onDocDown);
    return () => window.removeEventListener("mousedown", onDocDown);
  }, [onClose]);

  return (
    <div ref={popRef} className="nle-color-popover" role="dialog" aria-label="Tinta calendario">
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
