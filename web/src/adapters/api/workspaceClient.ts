import type { MediaPoolItem, SessionAnchor, StorylineTask } from "../../domain/sessionFsm";
import type { SolveOutput, SplitPolicy } from "../../domain/solver";

const DEFAULT_REQUEST_TIMEOUT_MS = 3000;
const TRANSIENT_PROXY_RETRY_DELAY_MS = 120;
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BackendSyncStatus = "LOCAL_FIRST" | "SYNCED" | "SYNCING";

export interface WorkspaceRemoteSnapshot {
  readonly revision: number;
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly anchors: readonly SessionAnchor[];
  readonly storyline: readonly StorylineTask[];
  readonly mediaPool: readonly MediaPoolItem[];
  readonly layout: SolveOutput;
}

export type WorkspaceCommandType =
  | "ADD_POOL_ITEM"
  | "SCHEDULE_POOL_ITEM"
  | "UNSCHEDULE_TO_POOL"
  | "PUSH_RIPPLE_15M"
  | "COMPLETE_ACTIVE_EARLY"
  | "MICRO_SLICE_5M"
  | "SET_SPLIT_POLICY"
  | "ADJUST_ANCHOR_BUFFER"
  | "SCRUB_PLAYHEAD"
  | "CONFIGURE_HORIZON";

export interface WorkspaceCommandRequest {
  readonly commandId: string;
  readonly baseRevision?: number;
  readonly type: WorkspaceCommandType;
  readonly itemId?: string;
  readonly title?: string;
  readonly firstFrame?: string;
  readonly durationMin?: number;
  readonly minViableSliceMin?: number;
  readonly earliestStartMin?: number;
  readonly horizonDays?: number;
  readonly poolItemId?: string;
  readonly clipId?: string;
  readonly splitPolicy?: SplitPolicy;
  readonly anchorId?: string;
  readonly preBufferMin?: number;
  readonly postBufferMin?: number;
  readonly playheadMin?: number;
  readonly completedAtMin?: number;
}

export type ApiSyncResult<T> =
  | {
      readonly ok: true;
      readonly data: T;
    }
  | {
      readonly ok: false;
      readonly offline: boolean;
      readonly status: number | null;
    };

let cachedTenantId: string | null = null;
let deterministicSeq = 1;

export function generateUuidV4(): string {
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoObj !== undefined && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  if (cryptoObj !== undefined && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    return formatUuidBytes(bytes);
  }
  return generateDeterministicFallbackUuid(deterministicSeq++);
}

export function generateDeterministicFallbackUuid(sequence: number): string {
  const bytes = new Uint8Array(16);
  let state = (0x811c9dc5 ^ Math.trunc(sequence)) >>> 0;
  for (let i = 0; i < 16; i += 1) {
    state ^= i + 0x9e3779b9;
    state = Math.imul(state, 0x01000193) >>> 0;
    bytes[i] = state & 0xff;
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  return formatUuidBytes(bytes);
}

export function getOrCreateTenantId(): string {
  if (cachedTenantId !== null && UUID_V4_PATTERN.test(cachedTenantId)) {
    return cachedTenantId;
  }

  // Keep tenant session capability strictly in JS module closure memory (never persist tokens in localStorage/sessionStorage).
  const ephemeral = generateUuidV4();
  cachedTenantId = ephemeral;
  return ephemeral;
}

export async function probeWorkspaceSnapshot(
  day: string,
  tenantId: string = getOrCreateTenantId(),
): Promise<ApiSyncResult<WorkspaceRemoteSnapshot>> {
  return requestJson<WorkspaceRemoteSnapshot>(`/api/v1/workspaces/${encodeURIComponent(day)}`, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "X-Tenant-ID": tenantId,
    },
  });
}

export async function syncWorkspaceCommand(
  day: string,
  command: WorkspaceCommandRequest,
  tenantId: string = getOrCreateTenantId(),
): Promise<ApiSyncResult<WorkspaceRemoteSnapshot>> {
  return requestJson<WorkspaceRemoteSnapshot>(
    `/api/v1/workspaces/${encodeURIComponent(day)}/commands`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Tenant-ID": tenantId,
      },
      body: JSON.stringify(command),
    },
  );
}

export async function syncWorkspaceIcsFeed(
  day: string,
  rawIcs: string,
  tenantId: string = getOrCreateTenantId(),
): Promise<ApiSyncResult<WorkspaceRemoteSnapshot>> {
  return requestJson<WorkspaceRemoteSnapshot>(
    `/api/v1/workspaces/${encodeURIComponent(day)}/import-ics`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "text/calendar; charset=utf-8",
        "X-Tenant-ID": tenantId,
      },
      body: rawIcs,
    },
  );
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
  maxRetries: number = 1,
): Promise<ApiSyncResult<T>> {
  if (typeof fetch !== "function") {
    return { ok: false, offline: true, status: null };
  }

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timerId = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status >= 500 && attempt < maxRetries) {
          await delayMs(TRANSIENT_PROXY_RETRY_DELAY_MS);
          continue;
        }
        return {
          ok: false,
          offline: response.status >= 502 || response.status === 404,
          status: response.status,
        };
      }
      const payload = (await response.json()) as T;
      return { ok: true, data: payload };
    } catch {
      if (attempt < maxRetries) {
        await delayMs(TRANSIENT_PROXY_RETRY_DELAY_MS);
        continue;
      }
      return { ok: false, offline: true, status: null };
    } finally {
      clearTimeout(timerId);
    }
  }

  return { ok: false, offline: true, status: null };
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function formatUuidBytes(bytes: Uint8Array): string {
  const hex: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    hex.push((bytes[i] ?? 0).toString(16).padStart(2, "0"));
  }
  return (
    `${hex.slice(0, 4).join("")}-` +
    `${hex.slice(4, 6).join("")}-` +
    `${hex.slice(6, 8).join("")}-` +
    `${hex.slice(8, 10).join("")}-` +
    `${hex.slice(10, 16).join("")}`
  );
}
