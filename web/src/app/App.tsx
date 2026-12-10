import type { CalendarSessionState } from "../domain/calendarSession";
import { MINUTES_PER_DAY } from "../domain/civilTime";
import { CommandPalette } from "./components/CommandPalette";
import { EventInspector } from "./components/EventInspector";
import { NleTransportBar } from "./components/NleTransportBar";
import { PanoramicNavigatorBar } from "./components/PanoramicNavigatorBar";
import { TopHeaderBar } from "./components/TopHeaderBar";
import { TrackSidebar } from "./components/TrackSidebar";
import { useCalendarWorkspace } from "./hooks/useCalendarWorkspace";
import { computeCenteredPresetViewport, computePeriodStepDeltaMin } from "./nleUiUtils";

export interface AppProps {
  readonly initialState?: CalendarSessionState;
}

export function App({ initialState }: AppProps = {}) {
  const ws = useCalendarWorkspace(initialState);
  const { state, interactions } = ws;
  const winEndMin = state.viewportStartMin + state.viewportSpanMin;
  const inViewportCount = ws.visibleInstances.filter(
    (inst) => inst.endMin > state.viewportStartMin && inst.startMin < winEndMin,
  ).length;
  const inViewportAllDayCount = ws.geometry.allDayClips.filter(
    (c) => c.instance.endMin > state.viewportStartMin && c.instance.startMin < winEndMin,
  ).length;

  const stepPeriod = (direction: -1 | 1): void => {
    const delta = direction * computePeriodStepDeltaMin(state.viewportSpanMin);
    ws.animateViewportTo(state.viewportStartMin + delta, state.viewportSpanMin);
  };

  return (
    <div className="nle-shell">
      <TopHeaderBar
        syncStatus={ws.syncStatus}
        viewportStartMin={state.viewportStartMin}
        viewportSpanMin={state.viewportSpanMin}
        searchQuery={state.searchQuery}
        onSearchChange={(query) => ws.dispatch({ type: "SET_SEARCH_QUERY", query })}
        onPrevPeriod={() => stepPeriod(-1)}
        onJumpToday={ws.handleJumpToday}
        onNextPeriod={() => stepPeriod(1)}
        onImportIcsText={(rawIcs) => ws.dispatch({ type: "IMPORT_ICS", rawIcs })}
        onExportIcs={ws.handleExportIcs}
        onQuickCreateEvent={() => ws.handleQuickCreateEvent()}
        onOpenCommandPalette={() => ws.setIsCommandPaletteOpen(true)}
      />

      <NleTransportBar
        activeTool={state.activeTool}
        snapEnabled={state.snapEnabled}
        canUndo={state.canUndo}
        canRedo={state.canRedo}
        viewportSpanMin={state.viewportSpanMin}
        onSelectTool={(tool) => ws.dispatch({ type: "SET_TOOL", tool })}
        onToggleSnap={() => ws.dispatch({ type: "TOGGLE_SNAP" })}
        onUndo={() => ws.dispatch({ type: "UNDO" })}
        onRedo={() => ws.dispatch({ type: "REDO" })}
        onSelectScalePreset={ws.handleSelectScalePreset}
        onContinuousSpanChange={(spanMin) => {
          ws.cancelViewportAnimation();
          ws.rawDispatch({
            type: "SET_VIEWPORT",
            ...computeCenteredPresetViewport(
              state.viewportStartMin,
              state.viewportSpanMin,
              spanMin,
            ),
          });
        }}
        onStepZoom={(factor) => {
          ws.cancelViewportAnimation();
          ws.rawDispatch({ type: "ZOOM_AT_RATIO", factor, anchorRatio: 0.5 });
        }}
      />

      <PanoramicNavigatorBar
        viewportSpanMin={state.viewportSpanMin}
        hasSelectedEvent={ws.selectedEvent !== undefined}
        minimapContainerRef={ws.minimapContainerRef}
        minimapCanvasRef={ws.minimapCanvasRef}
        onPointerDown={interactions.handleMinimapPointerDown}
        onPointerMove={interactions.handleMinimapPointerMove}
        onPointerUp={interactions.handleMinimapPointerUp}
        onCloseInspector={() => ws.dispatch({ type: "SELECT_EVENT", eventId: null })}
      />

      <div className="nle-workspace-row">
        <TrackSidebar
          geometry={ws.geometry}
          visibleAllDayCount={inViewportAllDayCount}
          allTracks={state.tracks}
          trackEventCounts={ws.trackEventCounts}
          scrollRef={ws.trackSidebarScrollRef}
          isAddingTrack={ws.isAddingTrack}
          onSetAddingTrack={ws.setIsAddingTrack}
          onScrollTopChange={ws.setScrollTopPx}
          onAddTrack={(name) => ws.dispatch({ type: "ADD_TRACK", name })}
          onToggleVisibility={(trackId) =>
            ws.dispatch({ type: "TOGGLE_TRACK_VISIBILITY", trackId })
          }
          onSetTrackColor={(trackId, color) =>
            ws.dispatch({ type: "SET_TRACK_COLOR", trackId, color })
          }
          onRenameTrack={(trackId, name) => ws.dispatch({ type: "RENAME_TRACK", trackId, name })}
          onDeleteTrack={(trackId) => ws.dispatch({ type: "DELETE_TRACK", trackId })}
        />

        <div ref={ws.mainCanvasContainerRef} className="nle-canvas-stage">
          <canvas
            ref={ws.mainCanvasRef}
            className="nle-main-canvas"
            data-cursor={interactions.canvasCursor}
            onPointerDown={interactions.handleMainCanvasPointerDown}
            onPointerMove={interactions.handleMainCanvasPointerMove}
            onPointerUp={interactions.finishMainCanvasInteraction}
            onPointerCancel={interactions.cancelMainCanvasInteraction}
            onPointerLeave={interactions.handleMainCanvasLeave}
            onDoubleClick={interactions.handleMainCanvasDoubleClick}
          />
        </div>

        {ws.selectedEvent !== undefined && (
          <EventInspector
            event={ws.selectedEvent}
            tracks={state.tracks}
            titleInputRef={ws.inspectorTitleRef}
            onDispatch={ws.dispatch}
          />
        )}
      </div>

      <footer className="nle-status-bar">
        <span className="nle-status-hints">
          Trascina o doppio clic su traccia vuota per creare • Bordi <strong>[ ]</strong> durata •{" "}
          <strong>Rotellina</strong> zoom sul cursore • <strong>Ctrl+K</strong> comandi rapidi
        </span>
        <span className="nle-status-metrics tabular-nums">
          {state.lastImportNotice !== null ? `${state.lastImportNotice}  •  ` : ""}
          {inViewportCount} eventi in finestra ({state.tracks.length} calendari)
        </span>
      </footer>

      <CommandPalette
        open={ws.isCommandPaletteOpen}
        events={state.events}
        tracks={state.tracks}
        todayDayIndex={state.todayDayIndex}
        onClose={() => ws.setIsCommandPaletteOpen(false)}
        onFocusEvent={ws.handleFocusEvent}
        onJumpToDayIndex={(dIdx) =>
          ws.animateViewportTo(dIdx * MINUTES_PER_DAY, state.viewportSpanMin)
        }
        onJumpToday={ws.handleJumpToday}
        onQuickCreateEvent={(title) => ws.handleQuickCreateEvent(title)}
        onCreateTrack={(name) => {
          if (name !== undefined && name.trim().length > 0) {
            ws.dispatch({ type: "ADD_TRACK", name });
          } else {
            ws.setIsAddingTrack(true);
          }
        }}
        onSelectScalePreset={ws.handleSelectScalePreset}
        onSelectTool={(tool) => ws.dispatch({ type: "SET_TOOL", tool })}
      />
    </div>
  );
}
