import { type CSSProperties, type FormEvent, type RefObject, useRef, useState } from "react";
import { resolveTrackPalette } from "../../adapters/canvas/canvasTheme";
import type { CalendarTrack } from "../../domain/calendarModel";
import type { MultiTrackLayoutGeometry } from "../../domain/trackLayout";
import { Icon } from "./Icon";
import { HiddenTracksTray, type PopoverAnchorBox, TrackColorPopover } from "./TrackColorPopover";

export interface TrackSidebarProps {
  readonly geometry: MultiTrackLayoutGeometry;
  readonly visibleAllDayCount?: number;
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
  visibleAllDayCount,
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
  const [colorPopover, setColorPopover] = useState<{
    readonly trackId: string;
    readonly anchorBox: PopoverAnchorBox;
  } | null>(null);
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>("");
  const cancelRenameRef = useRef(false);

  const hiddenTracks = allTracks.filter((t) => !t.visible);

  const handleAddSubmit = (e: FormEvent): void => {
    e.preventDefault();
    if (newTrackName.trim().length === 0) return;
    onAddTrack(newTrackName.trim());
    setNewTrackName("");
    onSetAddingTrack(false);
  };

  const commitRename = (trackId: string): void => {
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false;
      return;
    }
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
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                onSetAddingTrack(false);
              }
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
        {(visibleAllDayCount ?? geometry.allDayClips.length) > 0 && (
          <span className="nle-count-pill tabular-nums">
            {visibleAllDayCount ?? geometry.allDayClips.length}
          </span>
        )}
      </div>

      <div
        ref={scrollRef}
        className="nle-track-list-scroll"
        onScroll={(e) => {
          onScrollTopChange(e.currentTarget.scrollTop);
          if (colorPopover !== null) setColorPopover(null);
        }}
      >
        {geometry.trackRows.map((row) => {
          const palette = resolveTrackPalette(row.track.color);
          const count = trackEventCounts.get(row.track.id) ?? 0;
          const isPopoverOpen = colorPopover?.trackId === row.track.id;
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
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitRename(row.track.id);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        cancelRenameRef.current = true;
                        setRenamingTrackId(null);
                      }
                    }}
                    aria-label="Rinomina calendario"
                  />
                ) : (
                  <div
                    className="nle-track-name"
                    title={`${row.track.name} (doppio clic per rinominare)`}
                    onDoubleClick={() => {
                      cancelRenameRef.current = false;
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
                onClick={(e) => {
                  if (isPopoverOpen) {
                    setColorPopover(null);
                  } else {
                    const r = e.currentTarget.getBoundingClientRect();
                    setColorPopover({
                      trackId: row.track.id,
                      anchorBox: { top: r.top, bottom: r.bottom, right: r.right },
                    });
                  }
                }}
                title="Scegli tinta traccia o opzioni"
              />

              {isPopoverOpen && colorPopover !== null && (
                <TrackColorPopover
                  currentColorHex={row.track.color}
                  canDelete={allTracks.length > 1}
                  anchorBox={colorPopover.anchorBox}
                  onSelectColor={(hex) => onSetTrackColor(row.track.id, hex)}
                  onStartRename={() => {
                    cancelRenameRef.current = false;
                    setRenameDraft(row.track.name);
                    setRenamingTrackId(row.track.id);
                  }}
                  onDelete={() => onDeleteTrack(row.track.id)}
                  onClose={() => setColorPopover(null)}
                />
              )}
            </div>
          );
        })}
      </div>

      <HiddenTracksTray hiddenTracks={hiddenTracks} onToggleVisibility={onToggleVisibility} />
    </aside>
  );
}
