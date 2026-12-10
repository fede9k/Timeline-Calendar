import { useEffect } from "react";
import type { CalendarSessionAction } from "../../domain/calendarSession";
import { isEditableTarget } from "../nleUiUtils";

export interface UseNleGlobalShortcutsParams {
  readonly selectedEventId: string | null;
  readonly isCommandPaletteOpen: boolean;
  readonly onToggleCommandPalette: () => void;
  readonly onCloseOverlays: () => void;
  readonly onJumpToday: () => void;
  readonly dispatch: (action: CalendarSessionAction) => void;
}

export function useNleGlobalShortcuts({
  selectedEventId,
  isCommandPaletteOpen,
  onToggleCommandPalette,
  onCloseOverlays,
  onJumpToday,
  dispatch,
}: UseNleGlobalShortcutsParams): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onToggleCommandPalette();
        return;
      }

      if (isCommandPaletteOpen) {
        return;
      }

      if (mod && e.key.toLowerCase() === "z") {
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "REDO" : "UNDO" });
        return;
      }

      if (mod && e.key.toLowerCase() === "y") {
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
        dispatch({ type: "REDO" });
        return;
      }

      if (e.key === "Escape") {
        onCloseOverlays();
        return;
      }

      if (isEditableTarget(e.target)) {
        return;
      }

      switch (e.key.toLowerCase()) {
        case "a":
          dispatch({ type: "SET_TOOL", tool: "SELECT" });
          break;
        case "b":
          dispatch({ type: "SET_TOOL", tool: "BLADE" });
          break;
        case "h":
          dispatch({ type: "SET_TOOL", tool: "HAND" });
          break;
        case "n":
          dispatch({ type: "TOGGLE_SNAP" });
          break;
        case "t":
          onJumpToday();
          break;
        case "=":
        case "+":
          dispatch({ type: "ZOOM_AT_RATIO", factor: 0.75, anchorRatio: 0.5 });
          break;
        case "-":
          dispatch({ type: "ZOOM_AT_RATIO", factor: 1.33, anchorRatio: 0.5 });
          break;
        case "delete":
        case "backspace":
          if (selectedEventId !== null) {
            e.preventDefault();
            dispatch({ type: "DELETE_EVENT", eventId: selectedEventId });
          }
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    dispatch,
    isCommandPaletteOpen,
    onCloseOverlays,
    onJumpToday,
    onToggleCommandPalette,
    selectedEventId,
  ]);
}
