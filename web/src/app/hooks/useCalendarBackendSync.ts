import {
  type Dispatch,
  type MutableRefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type BackendSyncStatus,
  fetchRemoteCalendar,
  generateUuidV4,
  pushCalendarMutation,
} from "../../adapters/api/calendarClient";
import type { CalendarSessionAction, CalendarSessionState } from "../../domain/calendarSession";

let bootstrapInFlight: Promise<
  | { readonly ok: true; readonly state: Pick<CalendarSessionState, "tracks" | "events"> }
  | { readonly ok: false }
> | null = null;

const PERSISTED_ACTION_TYPES: ReadonlySet<CalendarSessionAction["type"]> = new Set([
  "CREATE_EVENT",
  "UPDATE_EVENT",
  "DELETE_EVENT",
  "DUPLICATE_EVENT",
  "BLADE_SPLIT_EVENT",
  "ADD_TRACK",
  "TOGGLE_TRACK_VISIBILITY",
  "CYCLE_TRACK_COLOR",
  "SET_TRACK_COLOR",
  "RENAME_TRACK",
  "DELETE_TRACK",
  "IMPORT_ICS",
  "UNDO",
  "REDO",
]);

export function shouldPersistCalendarAction(action: CalendarSessionAction): boolean {
  return PERSISTED_ACTION_TYPES.has(action.type);
}

export function useCalendarBackendSync(
  stateRef: MutableRefObject<CalendarSessionState>,
  rawDispatch: Dispatch<CalendarSessionAction>,
): {
  readonly syncStatus: BackendSyncStatus;
  readonly syncSnapshotToBackend: (
    tracks: CalendarSessionState["tracks"],
    events: CalendarSessionState["events"],
  ) => void;
} {
  const [syncStatus, setSyncStatus] = useState<BackendSyncStatus>(() =>
    typeof fetch === "function" ? "SYNCING" : "LOCAL_FIRST",
  );
  const backendReadyRef = useRef<boolean>(false);
  const syncTimerRef = useRef<number | null>(null);

  const syncSnapshotToBackend = useCallback(
    (nextTracks: CalendarSessionState["tracks"], nextEvents: CalendarSessionState["events"]) => {
      if (!backendReadyRef.current) {
        return;
      }
      setSyncStatus("SYNCING");
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        void pushCalendarMutation({
          mutationId: generateUuidV4(),
          type: "REPLACE_SNAPSHOT",
          tracks: nextTracks,
          events: nextEvents,
        }).then((res) => {
          if (res.ok) {
            setSyncStatus("SYNCED");
          } else if (res.offline) {
            backendReadyRef.current = false;
            setSyncStatus("LOCAL_FIRST");
          } else {
            setSyncStatus("SYNCED");
          }
        });
      }, 220);
    },
    [],
  );

  useEffect(() => {
    let mounted = true;
    if (bootstrapInFlight === null) {
      const seedTracks = stateRef.current.tracks;
      const seedEvents = stateRef.current.events;
      bootstrapInFlight = (async () => {
        const current = await fetchRemoteCalendar();
        if (!current.ok) {
          return { ok: false as const };
        }
        if (current.data.tracks.length > 0) {
          return {
            ok: true as const,
            state: { tracks: current.data.tracks, events: current.data.events },
          };
        }
        const seeded = await pushCalendarMutation({
          mutationId: "initial-calendar-seed-v1",
          type: "BATCH_SEED",
          tracks: seedTracks,
          events: seedEvents,
        });
        if (!seeded.ok) {
          return { ok: false as const };
        }
        return {
          ok: true as const,
          state: { tracks: seeded.data.tracks, events: seeded.data.events },
        };
      })();
    }

    void bootstrapInFlight.then((res) => {
      if (!res.ok) {
        bootstrapInFlight = null;
      }
      if (!mounted) {
        return;
      }
      if (res.ok) {
        backendReadyRef.current = true;
        setSyncStatus("SYNCED");
        rawDispatch({
          type: "HYDRATE_REMOTE_SNAPSHOT",
          tracks: res.state.tracks,
          events: res.state.events,
        });
      } else {
        backendReadyRef.current = false;
        setSyncStatus("LOCAL_FIRST");
      }
    });

    return () => {
      mounted = false;
    };
  }, [rawDispatch, stateRef]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
    };
  }, []);

  return { syncStatus, syncSnapshotToBackend };
}
