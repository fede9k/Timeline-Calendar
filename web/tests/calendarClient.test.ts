import { describe, expect, it } from "vitest";
import {
  fetchRemoteCalendar,
  generateDeterministicFallbackUuid,
  generateUuidV4,
  getOrCreateTenantId,
  pushCalendarMutation,
  resetTenantSessionForTests,
} from "../src/adapters/api/calendarClient";

const RFC4122_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe("Encrypted Calendar Sync Client (UUID v4, GDPR Zero-Storage & Offline-First)", () => {
  it("generates canonical RFC 4122 UUID v4 tenant identifiers and deterministic fallbacks", () => {
    const primary = generateUuidV4();
    expect(primary).toMatch(RFC4122_V4_RE);

    const fallback1 = generateDeterministicFallbackUuid(1);
    const fallback2 = generateDeterministicFallbackUuid(2);
    expect(fallback1).toMatch(RFC4122_V4_RE);
    expect(fallback2).toMatch(RFC4122_V4_RE);
    expect(fallback1).not.toBe(fallback2);

    const tenantId = getOrCreateTenantId();
    expect(tenantId).toMatch(RFC4122_V4_RE);
    expect(getOrCreateTenantId()).toBe(tenantId);
  });

  it("never persists capability tokens or PII into window.localStorage or sessionStorage", () => {
    let storageTouched = false;
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: () => {
          storageTouched = true;
          return null;
        },
        setItem: () => {
          storageTouched = true;
        },
      },
      sessionStorage: {
        getItem: () => {
          storageTouched = true;
          return null;
        },
        setItem: () => {
          storageTouched = true;
        },
      },
    };
    try {
      resetTenantSessionForTests();
      const tid = getOrCreateTenantId();
      expect(tid).toMatch(RFC4122_V4_RE);
      expect(storageTouched).toBe(false);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it("degrades cleanly to offline status without throwing when backend endpoint is unreachable", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new Error("ECONNREFUSED"))) as typeof fetch;
    try {
      const result = await fetchRemoteCalendar("11111111-2222-4333-8444-555555555555");
      expect(result).toEqual({
        ok: false,
        offline: true,
        status: null,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("recovers transparently from a single transient proxy reset (502) on retry", async () => {
    const originalFetch = globalThis.fetch;
    let attempts = 0;
    const mockSnapshot = {
      revision: 1,
      idempotentReplay: false,
      tracks: [],
      events: [],
    };
    globalThis.fetch = (async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("Bad Gateway", { status: 502 });
      }
      return new Response(JSON.stringify(mockSnapshot), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const result = await pushCalendarMutation(
        {
          mutationId: "mut-1",
          type: "REPLACE_SNAPSHOT",
          tracks: [],
          events: [],
        },
        "11111111-2222-4333-8444-555555555555",
      );
      expect(attempts).toBe(2);
      expect(result).toEqual({
        ok: true,
        data: mockSnapshot,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
