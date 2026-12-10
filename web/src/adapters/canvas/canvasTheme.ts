export type TrackPaletteId =
  "cobalt" | "iris" | "emerald" | "amber" | "rose" | "cyan" | "tangerine" | "graphite";

export interface TrackPaletteTuple {
  readonly id: TrackPaletteId;
  readonly name: string;
  readonly labelIt: string;
  readonly rail: string;
  readonly fill: string;
  readonly fillHover: string;
  readonly fillSelected: string;
  readonly border: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
}

const FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
const FONT_MONO = '"Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export const OBSIDIAN_CANVAS_TOKENS = {
  surfaces: {
    timelineBed: "#090A0C",
    trackEven: "#090A0C",
    trackOdd: "#0D0F12",
    allDayBg: "#111317",
    rulerTier1Bg: "#16191E",
    rulerTier2Bg: "#121418",
    minimapBed: "#090A0C",
    minimapCurtain: "rgba(6, 7, 9, 0.62)",
  },
  tints: {
    weekendColumn: "rgba(255, 255, 255, 0.018)",
    weekendRuler: "rgba(255, 255, 255, 0.025)",
    todayColumn: "rgba(76, 139, 245, 0.045)",
    todayRuler: "rgba(76, 139, 245, 0.14)",
    todayMinimap: "rgba(76, 139, 245, 0.14)",
    nightBand: "rgba(0, 0, 0, 0.26)",
  },
  hairlines: {
    gridMinor: "rgba(255, 255, 255, 0.038)",
    gridMajor: "rgba(255, 255, 255, 0.068)",
    dayDivider: "rgba(255, 255, 255, 0.10)",
    weekDivider: "rgba(255, 255, 255, 0.17)",
    trackDivider: "rgba(255, 255, 255, 0.07)",
    subLaneDash: "rgba(255, 255, 255, 0.09)",
    rulerSeparator: "rgba(255, 255, 255, 0.08)",
    rulerTickMinor: "rgba(255, 255, 255, 0.10)",
    rulerTickMajor: "rgba(255, 255, 255, 0.20)",
    allDayBottom: "rgba(255, 255, 255, 0.12)",
    minimapDay: "rgba(255, 255, 255, 0.06)",
    minimapWeek: "rgba(255, 255, 255, 0.14)",
  },
  overlays: {
    todayPillBg: "#4C8BF5",
    todayPillText: "#FFFFFF",
    playheadRed: "#F04452",
    playheadGlow: "rgba(240, 68, 82, 0.24)",
    snapAmber: "#E5A429",
    lensAmber: "#E5A429",
    lensGripNotch: "#090A0C",
    skimmerLine: "rgba(243, 244, 246, 0.45)",
    skimmerBladeLine: "rgba(240, 68, 82, 0.85)",
    skimmerPillBg: "#1E2127",
    skimmerPillBorder: "rgba(255, 255, 255, 0.16)",
    skimmerPillTopHighlight: "rgba(255, 255, 255, 0.07)",
    skimmerBladePillBg: "#341318",
    skimmerBladePillBorder: "#F04452",
    skimmerPillText: "#F3F4F6",
    selectionRing: "#F5F7FA",
    selectionOuterHalo: "rgba(0, 0, 0, 0.55)",
    searchMatchRing: "#E5A429",
    clipTopHighlight: "rgba(255, 255, 255, 0.075)",
    trimHandleOverlay: "rgba(255, 255, 255, 0.14)",
    trimHandleNotch: "rgba(255, 255, 255, 0.88)",
    bladeCutDash: "#F04452",
  },
  text: {
    rulerDay: "#E5E7EB",
    rulerWeekend: "#9CA3AF",
    rulerToday: "#8AB4FA",
    rulerClockMajor: "#A1A7B3",
    rulerClockMinor: "#6C727F",
    minimapDay: "#6C727F",
    minimapWeek: "#A1A7B3",
    minimapToday: "#8AB4FA",
    calloutPrimary: "#E5E7EB",
    calloutSelected: "#FFFFFF",
    calloutSecondary: "#9CA3AF",
    draftLabel: "#F3F4F6",
  },
  fonts: {
    minimapDay: `600 10px ${FONT_SANS}`,
    rulerDay: `600 11px ${FONT_SANS}`,
    rulerDayToday: `700 11px ${FONT_SANS}`,
    rulerTodayPill: `700 9.5px ${FONT_SANS}`,
    rulerClock: `500 11px ${FONT_MONO}`,
    skimmerHud: `600 11px ${FONT_MONO}`,
    clipTitle: `600 12px ${FONT_SANS}`,
    clipTitleAllDay: `600 11.5px ${FONT_SANS}`,
    clipMeta: `500 11px ${FONT_MONO}`,
    calloutTitle: `600 11px ${FONT_SANS}`,
    calloutTitleSelected: `700 11px ${FONT_SANS}`,
    calloutClock: `500 11px ${FONT_MONO}`,
    draftLabel: `600 11px ${FONT_SANS}`,
  },
} as const;

/**
 * 8 Perceptually Calibrated Track Palettes for Obsidian Studio.
 * Every tuple is verified against WCAG 2.1 contrast thresholds across fill, fillHover, and fillSelected:
 *  - textPrimary >= 7.0:1 (WCAG AAA)
 *  - textSecondary >= 4.5:1 (WCAG AA)
 */
const COBALT_PALETTE: TrackPaletteTuple = {
  id: "cobalt",
  name: "Cobalt",
  labelIt: "Blu Cobalto",
  rail: "#4C8BF5",
  fill: "#131D31",
  fillHover: "#18253E",
  fillSelected: "#1D2D4B",
  border: "#2D4B7D",
  textPrimary: "#F4F7FF",
  textSecondary: "#B8CFF9",
};

export const TRACK_PALETTES: readonly TrackPaletteTuple[] = [
  COBALT_PALETTE,
  {
    id: "iris",
    name: "Iris",
    labelIt: "Iride",
    rail: "#8E6BF6",
    fill: "#1A1630",
    fillHover: "#221C3E",
    fillSelected: "#2A234C",
    border: "#4B3E88",
    textPrimary: "#F7F4FF",
    textSecondary: "#CEC3FA",
  },
  {
    id: "emerald",
    name: "Emerald",
    labelIt: "Smeraldo",
    rail: "#25B87A",
    fill: "#0F221B",
    fillHover: "#132B22",
    fillSelected: "#18352A",
    border: "#235F47",
    textPrimary: "#F0FCF6",
    textSecondary: "#AAE0C7",
  },
  {
    id: "amber",
    name: "Amber",
    labelIt: "Ambra",
    rail: "#E5A429",
    fill: "#221A0D",
    fillHover: "#2B2110",
    fillSelected: "#352914",
    border: "#6B501F",
    textPrimary: "#FFF8EC",
    textSecondary: "#E9CE99",
  },
  {
    id: "rose",
    name: "Rose",
    labelIt: "Rosa",
    rail: "#E55381",
    fill: "#26131B",
    fillHover: "#311822",
    fillSelected: "#3C1D2A",
    border: "#75334D",
    textPrimary: "#FFF3F7",
    textSecondary: "#F3BACB",
  },
  {
    id: "cyan",
    name: "Cyan",
    labelIt: "Ciano",
    rail: "#1FB6D4",
    fill: "#0E2127",
    fillHover: "#122A32",
    fillSelected: "#17343D",
    border: "#245B6C",
    textPrimary: "#F0FCFF",
    textSecondary: "#A8DEE9",
  },
  {
    id: "tangerine",
    name: "Tangerine",
    labelIt: "Mandarino",
    rail: "#EA6E34",
    fill: "#26160F",
    fillHover: "#311C13",
    fillSelected: "#3C2217",
    border: "#774026",
    textPrimary: "#FFF5EF",
    textSecondary: "#F3C3AA",
  },
  {
    id: "graphite",
    name: "Graphite",
    labelIt: "Grafite",
    rail: "#8E96A4",
    fill: "#17191E",
    fillHover: "#1E2127",
    fillSelected: "#252930",
    border: "#414753",
    textPrimary: "#F4F6F9",
    textSecondary: "#C5CAD3",
  },
] as const;

const DEFAULT_PALETTE: TrackPaletteTuple = COBALT_PALETTE;

const PALETTE_BY_HEX = new Map<string, TrackPaletteTuple>();
for (const p of TRACK_PALETTES) {
  PALETTE_BY_HEX.set(p.rail.toLowerCase(), p);
}
// Legacy prototype color aliases so previously saved/imported tracks seamlessly map to calibrated Obsidian palettes
const LEGACY_HEX_ALIASES: Readonly<Record<string, TrackPaletteId>> = {
  "#3b82f6": "cobalt",
  "#2563eb": "cobalt",
  "#8b5cf6": "iris",
  "#10b981": "emerald",
  "#f59e0b": "amber",
  "#ec4899": "rose",
  "#06b6d4": "cyan",
  "#ef4444": "tangerine",
  "#64748b": "graphite",
};
for (const [hex, id] of Object.entries(LEGACY_HEX_ALIASES)) {
  const found = TRACK_PALETTES.find((p) => p.id === id);
  if (found !== undefined) {
    PALETTE_BY_HEX.set(hex, found);
  }
}

export function resolveTrackPalette(colorHex: string): TrackPaletteTuple {
  const key = colorHex.trim().toLowerCase();
  const exact = PALETTE_BY_HEX.get(key);
  if (exact !== undefined) {
    return exact;
  }
  const rgb = parseHexRgb(key);
  if (rgb === null) {
    return DEFAULT_PALETTE;
  }
  let best = DEFAULT_PALETTE;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const candidate of TRACK_PALETTES) {
    const cRgb = parseHexRgb(candidate.rail);
    if (cRgb === null) {
      continue;
    }
    const dr = rgb[0] - cRgb[0];
    const dg = rgb[1] - cRgb[1];
    const db = rgb[2] - cRgb[2];
    const dist = dr * dr * 2 + dg * dg * 4 + db * db * 3;
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

export function hexToRgba(hex: string, alpha: number): string {
  const rgb = parseHexRgb(hex);
  if (rgb === null) {
    return `rgba(76, 139, 245, ${alpha})`;
  }
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

export function computeRelativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (rgb === null) {
    return 0;
  }
  const lin = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

export function computeWcagContrastRatio(hexA: string, hexB: string): number {
  const lumA = computeRelativeLuminance(hexA);
  const lumB = computeRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseHexRgb(hex: string): readonly [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return null;
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}
