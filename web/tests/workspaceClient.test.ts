import { describe, expect, it } from "vitest";
import {
  generateDeterministicFallbackUuid,
  generateUuidV4,
  getOrCreateTenantId,
  probeWorkspaceSnapshot,
} from "../src/adapters/api/workspaceClient";

const RFC4122_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe("Workspace Background Sync Client (UUID v4 & Offline-First Degradation)", () => {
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
      const result = await probeWorkspaceSnapshot(
        "2026-03-16",
        "11111111-2222-4333-8444-555555555555",
      );
      expect(result).toEqual({
        ok: false,
        offline: true,
        status: null,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("recovers transparently from a single transient proxy reset (ECONNRESET / 502) on retry", async () => {
    const originalFetch = globalThis.fetch;
    let attempts = 0;
    const mockSnapshot = {
      revision: 1,
      dayInPointMin: 0,
      dayOutPointMin: 10080,
      playheadMin: 540,
      anchors: [],
      storyline: [],
      mediaPool: [],
      layout: { scheduledSlices: [], overflow: [] },
    };
    globalThis.fetch = (async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("Bad Gateway (ECONNRESET)", { status: 502 });
      }
      return new Response(JSON.stringify(mockSnapshot), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const result = await probeWorkspaceSnapshot(
        "2026-03-16",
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
