import { type ChangeEvent, useRef } from "react";
import type { BackendSyncStatus } from "../../adapters/api/calendarClient";
import { formatVisibleRangeHeaderItalian } from "../../domain/civilTime";
import { Icon } from "./Icon";

export interface TopHeaderBarProps {
  readonly syncStatus: BackendSyncStatus;
  readonly viewportStartMin: number;
  readonly viewportSpanMin: number;
  readonly searchQuery: string;
  readonly onSearchChange: (query: string) => void;
  readonly onPrevPeriod: () => void;
  readonly onJumpToday: () => void;
  readonly onNextPeriod: () => void;
  readonly onImportIcsText: (rawIcs: string) => void;
  readonly onExportIcs: () => void;
  readonly onQuickCreateEvent: () => void;
  readonly onOpenCommandPalette: () => void;
}

export function TopHeaderBar({
  syncStatus,
  viewportStartMin,
  viewportSpanMin,
  searchQuery,
  onSearchChange,
  onPrevPeriod,
  onJumpToday,
  onNextPeriod,
  onImportIcsText,
  onExportIcs,
  onQuickCreateEvent,
  onOpenCommandPalette,
}: TopHeaderBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const windowEndMin = viewportStartMin + viewportSpanMin;

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file === undefined) {
      return;
    }
    void file.text().then((rawIcs) => {
      onImportIcsText(rawIcs);
    });
    e.target.value = "";
  };

  const syncTitle =
    syncStatus === "SYNCED"
      ? "Workspace Cifrato AES-256-GCM Sincronizzato"
      : syncStatus === "SYNCING"
        ? "Sincronizzazione cifrata in corso..."
        : "Modalità Locale Offline-First";

  const syncLabel =
    syncStatus === "SYNCED" ? "AES-256" : syncStatus === "SYNCING" ? "Sync..." : "Locale";

  return (
    <header className="nle-top-header">
      <div className="nle-header-cluster">
        <div className="nle-brand">
          <span className="nle-brand-mark">
            <Icon name="timeline-brand" size={14} />
          </span>
          <span className="nle-brand-title">Timeline Calendar</span>
          <span className="nle-sync-pill" data-status={syncStatus} title={syncTitle}>
            <span className="nle-sync-dot" />
            <span>{syncLabel}</span>
          </span>
        </div>

        <div className="nle-v-divider" />

        <div className="nle-capsule" role="group" aria-label="Navigazione periodo">
          <button
            type="button"
            className="nle-capsule-btn"
            onClick={onPrevPeriod}
            title="Periodo precedente"
            aria-label="Periodo precedente"
          >
            <Icon name="chevron-left" size={14} />
          </button>
          <button
            type="button"
            className="nle-capsule-btn"
            onClick={onJumpToday}
            title="Vai a Oggi (Tasto T)"
          >
            Oggi
          </button>
          <button
            type="button"
            className="nle-capsule-btn"
            onClick={onNextPeriod}
            title="Periodo successivo"
            aria-label="Periodo successivo"
          >
            <Icon name="chevron-right" size={14} />
          </button>
        </div>

        <span className="nle-range-label tabular-nums">
          {formatVisibleRangeHeaderItalian(viewportStartMin, windowEndMin)}
        </span>
      </div>

      <div className="nle-header-cluster nle-header-actions">
        <div className="nle-search-box">
          <span className="nle-search-icon">
            <Icon name="search" size={14} />
          </span>
          <input
            type="text"
            className="nle-search-input"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Cerca eventi..."
            aria-label="Filtra eventi sulla timeline"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              className="nle-search-clear"
              onClick={() => onSearchChange("")}
              title="Cancella filtro"
              aria-label="Cancella filtro"
            >
              <Icon name="close" size={12} />
            </button>
          )}
        </div>

        <button
          type="button"
          className="nle-btn"
          onClick={onOpenCommandPalette}
          title="Apri Command Palette rapida (Ctrl+K)"
        >
          <Icon name="command" size={14} />
          <span>Comandi</span>
          <kbd className="nle-kbd">Ctrl K</kbd>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".ics,text/calendar"
          onChange={handleFileChange}
          className="sr-only-input"
        />
        <div className="nle-capsule" role="group" aria-label="Importa ed esporta calendario .ics">
          <button
            type="button"
            className="nle-capsule-btn"
            onClick={() => fileInputRef.current?.click()}
            title="Importa calendario standard RFC 5545 (.ics)"
          >
            <Icon name="upload" size={14} />
            <span>Importa .ics</span>
          </button>
          <button
            type="button"
            className="nle-capsule-btn"
            onClick={onExportIcs}
            title="Esporta tutti gli eventi in formato standard .ics"
          >
            <Icon name="download" size={14} />
            <span>Esporta .ics</span>
          </button>
        </div>

        <button type="button" className="nle-btn nle-btn-primary" onClick={onQuickCreateEvent}>
          <Icon name="plus" size={14} />
          <span>Nuovo Evento</span>
        </button>
      </div>
    </header>
  );
}
