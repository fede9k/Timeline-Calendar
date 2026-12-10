import { type CSSProperties, type FormEvent, type RefObject, useState } from "react";
import { resolveTrackPalette } from "../../adapters/canvas/canvasTheme";
import type { CalendarTrack } from "../../domain/calendarModel";
import type { MultiTrackLayoutGeometry } from "../../domain/trackLayout";
import { Icon } from "./Icon";
import { TrackColorPopover } from "./TrackColorPopover";

export interface TrackSidebarProps {
  readonly geometry: MultiTrackLayoutGeometry;
  readonly allTracks: readonly CalendarTrack[];
  readonly trackEventCounts: ReadonlyMap<string, number>;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly isAddingTrack: boolean;
  readonly onSetAddingTrack: (open: boolean) => void;
  readonly onScrollTopChange: (scrollTop: number) => void;
  readonly onAddTrack: (name: string) => void;
  readonly onToggleVisibility: (trackId: string) => void;
  readonly onSetTrackColor: (trackId: string, colorHex: string) => void;
  readonly onRenameTrack: (trackId: string, nextName: string) => void;
  readonly onDeleteTrack: (trackId: string) => void;
}

export function TrackSidebar({
  geometry,
  allTracks,
  trackEventCounts,
  scrollRef,
  isAddingTrack,
  onSetAddingTrack,
  onScrollTopChange,
  onAddTrack,
  onToggleVisibility,
  onSetTrackColor,
  onRenameTrack,
  onDeleteTrack,
}: TrackSidebarProps) {
  const [newTrackName, setNewTrackName] = useState<string>("");
  const [colorPopoverTrackId, setColorPopoverTrackId] = useState<string | null>(null);
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>("");

  const hiddenTracks = allTracks.filter((t) => !t.visible);

  const handleAddSubmit = (e: FormEvent): void => {
    e.preventDefault();
    if (newTrackName.trim().length === 0) return;
    onAddTrack(newTrackName.trim());
    setNewTrackName("");
    onSetAddingTrack(false);
  };

  const commitRename = (trackId: string): void => {
    const clean = renameDraft.trim();
    if (clean.length > 0) onRenameTrack(trackId, clean);
    setRenamingTrackId(null);
  };

  return (
    <aside className="nle-track-sidebar">
      <div className="nle-sidebar-ruler-head" style={{ height: geometry.rulerHeightPx }}>
        <span className="nle-section-tag">CALENDARI / TRACCE</span>
        <button
          type="button"
          className="nle-btn nle-btn-sm"
          onClick={() => onSetAddingTrack(!isAddingTrack)}
          title="Aggiungi un nuovo calendario / traccia orizzontale"
        >
          <Icon name="plus" size={12} />
          <span>Traccia</span>
        </button>
      </div>

      {isAddingTrack && (
        <form onSubmit={handleAddSubmit} className="nle-add-track-form">
          <input
            type="text"
            autoFocus
            className="nle-input"
            value={newTrackName}
            onChange={(e) => setNewTrackName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onSetAddingTrack(false);
            }}
            placeholder="Nome calendario..."
            aria-label="Nome nuovo calendario"
          />
          <button type="submit" className="nle-btn nle-btn-sm nle-btn-primary">
            Crea
          </button>
        </form>
      )}

      <div className="nle-sidebar-allday-row" style={{ height: geometry.allDayHeightPx }}>
        <span>Tutto il giorno</span>
        {geometry.allDayClips.length > 0 && (
          <span className="nle-count-pill tabular-nums">{geometry.allDayClips.length}</span>
        )}
      </div>

      <div
        ref={scrollRef}
        className="nle-track-list-scroll"
        onScroll={(e) => onScrollTopChange(e.currentTarget.scrollTop)}
      >
        {geometry.trackRows.map((row) => {
          const palette = resolveTrackPalette(row.track.color);
          const count = trackEventCounts.get(row.track.id) ?? 0;
          const isPopoverOpen = colorPopoverTrackId === row.track.id;
          const isRenaming = renamingTrackId === row.track.id;

          return (
            <div
              key={row.track.id}
              className="nle-track-row"
              style={{ height: row.heightPx, "--track-rail": palette.rail } as CSSProperties}
            >
              <div className="nle-track-rail" />
              <button
                type="button"
                role="checkbox"
                aria-checked="true"
                className="nle-vis-toggle"
                onClick={() => onToggleVisibility(row.track.id)}
                title={`Nascondi calendario ${row.track.name}`}
              >
                <Icon name="check" size={12} />
              </button>

              <div className="nle-track-info">
                {isRenaming ? (
                  <input
                    type="text"
                    autoFocus
                    className="nle-track-rename-input"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={() => commitRename(row.track.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(row.track.id);
                      if (e.key === "Escape") setRenamingTrackId(null);
                    }}
                    aria-label="Rinomina calendario"
                  />
                ) : (
                  <div
                    className="nle-track-name"
                    title={`${row.track.name} (doppio clic per rinominare)`}
                    onDoubleClick={() => {
                      setRenameDraft(row.track.name);
                      setRenamingTrackId(row.track.id);
                    }}
                  >
                    {row.track.name}
                  </div>
                )}
                <div className="nle-track-meta tabular-nums">
                  {count} {count === 1 ? "evento" : "eventi"}
                  {row.laneCount > 1 ? ` • ${row.laneCount} corsie` : ""}
                </div>
              </div>

              <button
                type="button"
                className="nle-swatch-trigger"
                aria-label={`Colore traccia ${row.track.name}`}
                aria-expanded={isPopoverOpen}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => setColorPopoverTrackId(isPopoverOpen ? null : row.track.id)}
                title="Scegli tinta traccia o opzioni"
              />

              {isPopoverOpen && (
                <TrackColorPopover
                  currentColorHex={row.track.color}
                  canDelete={allTracks.length > 1}
                  onSelectColor={(hex) => onSetTrackColor(row.track.id, hex)}
                  onStartRename={() => {
                    setRenameDraft(row.track.name);
                    setRenamingTrackId(row.track.id);
                  }}
                  onDelete={() => onDeleteTrack(row.track.id)}
                  onClose={() => setColorPopoverTrackId(null)}
                />
              )}
            </div>
          );
        })}
      </div>

      {hiddenTracks.length > 0 && (
        <div className="nle-hidden-tray">
          <div className="nle-section-tag tabular-nums">
            CALENDARI NASCOSTI ({hiddenTracks.length})
          </div>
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
      )}
    </aside>
  );
}
