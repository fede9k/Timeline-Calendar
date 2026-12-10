import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { formatDurationBadgeItalian } from "../../domain/civilTime";
import { Icon } from "./Icon";

export interface PanoramicNavigatorBarProps {
  readonly viewportSpanMin: number;
  readonly hasSelectedEvent: boolean;
  readonly minimapContainerRef: RefObject<HTMLDivElement | null>;
  readonly minimapCanvasRef: RefObject<HTMLCanvasElement | null>;
  readonly onPointerDown: (e: ReactPointerEvent<HTMLCanvasElement>) => void;
  readonly onPointerMove: (e: ReactPointerEvent<HTMLCanvasElement>) => void;
  readonly onPointerUp: () => void;
  readonly onCloseInspector: () => void;
}

export function PanoramicNavigatorBar({
  viewportSpanMin,
  hasSelectedEvent,
  minimapContainerRef,
  minimapCanvasRef,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onCloseInspector,
}: PanoramicNavigatorBarProps) {
  return (
    <div className="nle-minimap-row">
      <div className="nle-minimap-sidebar-cap">
        <span>PANORAMICA</span>
        <span className="nle-minimap-span-badge tabular-nums">
          {formatDurationBadgeItalian(viewportSpanMin)}
        </span>
      </div>

      <div ref={minimapContainerRef} className="nle-minimap-stage">
        <canvas
          ref={minimapCanvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="nle-minimap-canvas"
        />
      </div>

      {hasSelectedEvent && (
        <div className="nle-inspector-top-cap">
          <span>ISPETTORE EVENTO</span>
          <button
            type="button"
            className="nle-icon-btn"
            onClick={onCloseInspector}
            title="Chiudi Ispettore (Esc)"
            aria-label="Chiudi Ispettore"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
