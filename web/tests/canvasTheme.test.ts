import { describe, expect, it } from "vitest";
import {
  computeWcagContrastRatio,
  OBSIDIAN_CANVAS_TOKENS,
  resolveTrackPalette,
  TRACK_PALETTES,
} from "../src/adapters/canvas/canvasTheme";

describe("Obsidian Studio Canvas Theme & 8 Calibrated Track Palettes", () => {
  it("defines exactly 8 distinct professional track palettes with valid 6-digit hex colors", () => {
    expect(TRACK_PALETTES).toHaveLength(8);
    expect(TRACK_PALETTES.map((p) => p.name)).toEqual([
      "Cobalt",
      "Iris",
      "Emerald",
      "Amber",
      "Rose",
      "Cyan",
      "Tangerine",
      "Graphite",
    ]);

    const seenRails = new Set<string>();
    for (const p of TRACK_PALETTES) {
      expect(p.rail).toMatch(/^#[0-9A-F]{6}$/);
      expect(seenRails.has(p.rail)).toBe(false);
      seenRails.add(p.rail);
    }
  });

  it("satisfies WCAG AAA (>= 7:1) on clip titles and WCAG AA (>= 4.5:1) on time metadata across all 8 palettes and states", () => {
    for (const p of TRACK_PALETTES) {
      const surfaces = [
        { label: "fill", bg: p.fill },
        { label: "fillHover", bg: p.fillHover },
        { label: "fillSelected", bg: p.fillSelected },
      ] as const;

      for (const s of surfaces) {
        const primaryRatio = computeWcagContrastRatio(p.textPrimary, s.bg);
        const secondaryRatio = computeWcagContrastRatio(p.textSecondary, s.bg);

        expect(
          primaryRatio,
          `${p.name}.${s.label} textPrimary contrast (${primaryRatio.toFixed(2)}:1) must be >= 7.0`,
        ).toBeGreaterThanOrEqual(7.0);

        expect(
          secondaryRatio,
          `${p.name}.${s.label} textSecondary contrast (${secondaryRatio.toFixed(2)}:1) must be >= 4.5`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("maps legacy and arbitrary hex colors deterministically to calibrated palettes", () => {
    expect(resolveTrackPalette("#3b82f6").id).toBe("cobalt");
    expect(resolveTrackPalette("#8b5cf6").id).toBe("iris");
    expect(resolveTrackPalette("#10b981").id).toBe("emerald");
    expect(resolveTrackPalette("#f59e0b").id).toBe("amber");
    expect(resolveTrackPalette("#778089").id).toBe("graphite");
    expect(OBSIDIAN_CANVAS_TOKENS.surfaces.timelineBed).toBe("#090A0C");
  });
});
