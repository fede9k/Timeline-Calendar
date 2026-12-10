import type { CSSProperties } from "react";
import type { NleToolMode } from "../../domain/calendarModel";
import { logSliderToSpan, spanToLogSlider, ZOOM_PRESETS } from "../nleUiUtils";
import { Icon, type IconName } from "./Icon";

export interface NleTransportBarProps {
  readonly activeTool: NleToolMode;
  readonly snapEnabled: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly viewportSpanMin: number;
  readonly onSelectTool: (tool: NleToolMode) => void;
  readonly onToggleSnap: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onSelectScalePreset: (spanMin: number) => void;
  readonly onContinuousSpanChange: (spanMin: number) => void;
  readonly onStepZoom: (factor: number) => void;
}

const TOOL_SPECS: readonly {
  readonly tool: NleToolMode;
  readonly label: string;
  readonly shortcut: string;
  readonly icon: IconName;
  readonly hint: string;
}[] = [
  {
    tool: "SELECT",
    label: "Selezione",
    shortcut: "A",
    icon: "cursor",
    hint: "Sposta, ridimensiona bordi [ ] o trascina sullo spazio vuoto per creare (A)",
  },
  {
    tool: "BLADE",
    label: "Lametta",
    shortcut: "B",
    icon: "scissors",
    hint: "Dividi un evento in due blocchi distinti nel punto cliccato (B)",
  },
  {
    tool: "HAND",
    label: "Mano",
    shortcut: "H",
    icon: "hand",
    hint: "Trascina per scorrere lungo la timeline orizzontale (H)",
  },
];

export function NleTransportBar({
  activeTool,
  snapEnabled,
  canUndo,
  canRedo,
  viewportSpanMin,
  onSelectTool,
  onToggleSnap,
  onUndo,
  onRedo,
  onSelectScalePreset,
  onContinuousSpanChange,
  onStepZoom,
}: NleTransportBarProps) {
  const sliderValue = 1000 - spanToLogSlider(viewportSpanMin);
  const pct = `${(sliderValue / 10).toFixed(1)}%`;

  return (
    <div className="nle-transport-bar">
      <div className="nle-transport-group">
        <div className="nle-capsule" role="toolbar" aria-label="Strumenti editing NLE">
          {TOOL_SPECS.map((item) => {
            const active = activeTool === item.tool;
            return (
              <button
                key={item.tool}
                type="button"
                className="nle-capsule-btn"
                data-active={active}
                aria-pressed={active}
                onClick={() => onSelectTool(item.tool)}
                title={item.hint}
              >
                <Icon name={item.icon} size={14} />
                <span>{item.label}</span>
                <kbd className="nle-kbd">{item.shortcut}</kbd>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="nle-btn nle-btn-sm nle-btn-amber"
          data-active={snapEnabled}
          aria-pressed={snapEnabled}
          onClick={onToggleSnap}
          title="Aggancio magnetico ai bordi degli eventi e alla griglia oraria senza spostare altri eventi (N)"
        >
          <Icon name="magnet" size={14} />
          <span>Snap</span>
          <kbd className="nle-kbd">N</kbd>
        </button>

        <div className="nle-v-divider" />

        <div className="nle-capsule" role="group" aria-label="Cronologia modifiche">
          <button
            type="button"
            className="nle-capsule-btn"
            disabled={!canUndo}
            onClick={onUndo}
            title="Annulla ultima modifica (Ctrl/Cmd+Z)"
          >
            <Icon name="undo" size={14} />
            <span>Annulla</span>
          </button>
          <button
            type="button"
            className="nle-capsule-btn"
            disabled={!canRedo}
            onClick={onRedo}
            title="Ripeti modifica (Ctrl/Cmd+Shift+Z)"
          >
            <Icon name="redo" size={14} />
            <span>Ripeti</span>
          </button>
        </div>
      </div>

      <div className="nle-transport-group">
        <span className="nle-section-tag">Scala</span>

        <div className="nle-capsule" role="group" aria-label="Scala temporale">
          {ZOOM_PRESETS.map((preset) => {
            const isCurrent = Math.abs(viewportSpanMin - preset.spanMin) / preset.spanMin < 0.14;
            return (
              <button
                key={preset.label}
                type="button"
                className="nle-capsule-btn tabular-nums"
                data-active={isCurrent}
                aria-pressed={isCurrent}
                onClick={() => onSelectScalePreset(preset.spanMin)}
                title={preset.fullLabel}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="nle-zoom-cluster">
          <button
            type="button"
            className="nle-zoom-step-btn"
            onClick={() => onStepZoom(1.28)}
            title="Riduci zoom (-)"
            aria-label="Riduci zoom"
          >
            <Icon name="minus" size={12} />
          </button>
          <input
            type="range"
            className="nle-zoom-slider"
            aria-label="Zoom continuo timeline"
            min={0}
            max={1000}
            value={sliderValue}
            style={{ "--zoom-pct": pct } as CSSProperties}
            onChange={(e) => {
              const targetSpan = logSliderToSpan(1000 - Number(e.target.value));
              onContinuousSpanChange(targetSpan);
            }}
            title="Zoom continuo orizzontale (da 3 ore a 45 giorni)"
          />
          <button
            type="button"
            className="nle-zoom-step-btn"
            onClick={() => onStepZoom(0.78)}
            title="Aumenta zoom (+)"
            aria-label="Aumenta zoom"
          >
            <Icon name="plus" size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}
