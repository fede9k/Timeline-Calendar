import type { CalendarEvent, CalendarTrack } from "../../domain/calendarModel";
import {
  type ApiSyncResult,
  type BackendSyncStatus,
  generateDeterministicFallbackUuid,
  generateUuidV4,
  getOrCreateTenantId,
  resetTenantSessionForTests,
} from "./tenantSession";

export type { ApiSyncResult, BackendSyncStatus };
export {
  generateDeterministicFallbackUuid,
  generateUuidV4,
  getOrCreateTenantId,
  resetTenantSessionForTests,
};

const DEFAULT_TIMEOUT_MS = 3500;
const RETRY_DELAY_MS = 120;

export interface RemoteCalendarSnapshot {
  readonly revision: number;
  readonly idempotentReplay: boolean;
  readonly tracks: readonly CalendarTrack[];
  readonly events: readonly CalendarEvent[];
}

export type CalendarMutationPayload =
  | {
      readonly mutationId: string;
      readonly type: "BATCH_SEED" | "REPLACE_SNAPSHOT";
      readonly tracks: readonly CalendarTrack[];
      readonly events: readonly CalendarEvent[];
    }
  | {
      readonly mutationId: string;
      readonly type: "UPSERT_TRACK";
      readonly track: CalendarTrack;
    }
  | {
      readonly mutationId: string;
      readonly type: "DELETE_TRACK";
      readonly trackId: string;
    }
  | {
      readonly mutationId: string;
      readonly type: "UPSERT_EVENT";
      readonly event: CalendarEvent;
    }
  | {
      readonly mutationId: string;
      readonly type: "DELETE_EVENT";
      readonly eventId: string;
    }
  | {
      readonly mutationId: string;
      readonly type: "SPLIT_EVENT";
      readonly eventId: string;
      readonly cutMin: number;
      readonly secondId: string;
    };

export async function fetchRemoteCalendar(
  tenantId: string = getOrCreateTenantId(),
): Promise<ApiSyncResult<RemoteCalendarSnapshot>> {
  return requestCalendarJson<RemoteCalendarSnapshot>("/api/v1/calendar", {
    method: "GET",
    headers: {
      Accept: "application/json",
      "X-Tenant-ID": tenantId,
    },
  });
}

export async function pushCalendarMutation(
  mutation: CalendarMutationPayload,
  tenantId: string = getOrCreateTenantId(),
): Promise<ApiSyncResult<RemoteCalendarSnapshot>> {
  return requestCalendarJson<RemoteCalendarSnapshot>("/api/v1/calendar/mutations", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Tenant-ID": tenantId,
    },
    body: JSON.stringify(mutation),
  });
}

async function requestCalendarJson<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  maxRetries: number = 2,
): Promise<ApiSyncResult<T>> {
  if (typeof fetch !== "function") {
    return { ok: false, offline: true, status: null };
  }

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status >= 500 && attempt < maxRetries) {
          await waitMs(RETRY_DELAY_MS);
          continue;
        }
        return {
          ok: false,
          offline: response.status >= 502 || response.status === 404,
          status: response.status,
        };
      }
      const data = (await response.json()) as T;
      return { ok: true, data };
    } catch {
      if (attempt < maxRetries) {
        await waitMs(RETRY_DELAY_MS);
        continue;
      }
      return { ok: false, offline: true, status: null };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, offline: true, status: null };
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
