const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type BackendSyncStatus = "LOCAL_FIRST" | "SYNCED" | "SYNCING";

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

export function resetTenantSessionForTests(): void {
  cachedTenantId = null;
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
