import type { CalendarTrack, NleToolMode } from "../../domain/calendarModel";
import {
  civilFromDays,
  dayIndexFromMin,
  formatDayRulerLabelItalian,
  formatDurationBadgeItalian,
  formatEventTimeRangeItalian,
  formatHHMM,
  formatSkimmerBadgeItalian,
  formatTimeOnlyMin,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  weekdayMondayZero,
} from "../../domain/civilTime";
import type { MultiTrackLayoutGeometry, PositionedClip } from "../../domain/trackLayout";
import { hexToRgba, OBSIDIAN_CANVAS_TOKENS, resolveTrackPalette } from "./canvasTheme";

export interface DraftEventPreview {
  readonly trackId: string;
  readonly isAllDay: boolean;
  readonly startMin: number;
  readonly endMin: number;
  readonly color: string;
}

export interface HorizontalCalendarRenderProps {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly devicePixelRatio: number;
  readonly viewportStartMin: number;
  readonly viewportSpanMin: number;
  readonly scrollTopPx: number;
  readonly todayDayIndex: number;
  readonly nowEpochMin: number;
  readonly activeTool: NleToolMode;
  readonly searchQuery: string;
  readonly selectedEventId: string | null;
  readonly hoveredInstanceId: string | null;
  readonly skimmerMin: number | null;
  readonly activeSnapEdgeMin: number | null;
  readonly bladePreview: {
    readonly instanceId: string;
    readonly cutMin: number;
  } | null;
  readonly draftPreview: DraftEventPreview | null;
  readonly liveHUDLabel: string | null;
  readonly geometry: MultiTrackLayoutGeometry;
}

export type CanvasHitTarget =
  | { readonly kind: "RULER"; readonly minute: number }
  | { readonly kind: "CLIP_TRIM_START"; readonly clip: PositionedClip }
  | { readonly kind: "CLIP_TRIM_END"; readonly clip: PositionedClip }
  | { readonly kind: "CLIP_BODY"; readonly clip: PositionedClip }
  | { readonly kind: "EMPTY_ALL_DAY"; readonly minute: number }
  | { readonly kind: "EMPTY_TRACK"; readonly track: CalendarTrack; readonly minute: number }
  | { readonly kind: "OUTSIDE"; readonly minute: number };

export interface NavigatorMinimapProps {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly devicePixelRatio: number;
  readonly panoStartMin: number;
  readonly panoSpanMin: number;
  readonly viewportStartMin: number;
  readonly viewportSpanMin: number;
  readonly todayDayIndex: number;
  readonly nowEpochMin: number;
  readonly clips: readonly {
    readonly startMin: number;
    readonly endMin: number;
    readonly color: string;
    readonly trackIndex: number;
  }[];
  readonly trackCount: number;
}

const TRIM_HANDLE_HIT_PX = 8;
const CLIP_RAIL_WIDTH_PX = 3.5;
const CLIP_RADIUS_PX = 6;
const LATERAL_CALLOUT_MAX_CLIP_WIDTH_PX = 38;
const LATERAL_CALLOUT_MIN_SIDE_WIDTH_PX = 38;
const LATERAL_CALLOUT_MIN_ADVANTAGE_PX = 20;

export function canvasXToMinute(
  offsetX: number,
  cssWidth: number,
  viewportStartMin: number,
  viewportSpanMin: number,
): number {
  const safeW = Math.max(1, cssWidth);
  const ratio = Math.max(0, Math.min(1, offsetX / safeW));
  return viewportStartMin + ratio * viewportSpanMin;
}

export function minuteToCanvasX(
  epochMin: number,
  cssWidth: number,
  viewportStartMin: number,
  viewportSpanMin: number,
): number {
  const safeSpan = Math.max(1, viewportSpanMin);
  return ((epochMin - viewportStartMin) / safeSpan) * cssWidth;
}

export function computePanoramicBounds(
  viewportStartMin: number,
  viewportSpanMin: number,
): { readonly panoStartMin: number; readonly panoSpanMin: number } {
  const panoDays = Math.max(28, Math.ceil((viewportSpanMin / MINUTES_PER_DAY) * 3));
  const panoSpanMin = panoDays * MINUTES_PER_DAY;
  const centerDay = Math.floor((viewportStartMin + viewportSpanMin / 2) / MINUTES_PER_DAY);
  const snappedWeekCenterDay = Math.floor(centerDay / 7) * 7 + 3;
  const panoStartDay = snappedWeekCenterDay - Math.floor(panoDays / 2);
  return {
    panoStartMin: panoStartDay * MINUTES_PER_DAY,
    panoSpanMin,
  };
}

/**
 * Hit-tests pointer coordinates (offsetX, offsetY) against the sticky 2-tier ruler,
 * sticky All-Day strip, and vertically scrollable Multi-Track Calendar lanes.
 */
export function hitTestHorizontalCalendarCanvas(
  offsetX: number,
  offsetY: number,
  cssWidth: number,
  viewportStartMin: number,
  viewportSpanMin: number,
  scrollTopPx: number,
  geometry: MultiTrackLayoutGeometry,
): CanvasHitTarget {
  const minute = canvasXToMinute(offsetX, cssWidth, viewportStartMin, viewportSpanMin);
  const pinnedBottomY = geometry.allDayTopY + geometry.allDayHeightPx;

  if (offsetY < geometry.rulerHeightPx) {
    return { kind: "RULER", minute };
  }

  if (offsetY >= geometry.allDayTopY && offsetY < pinnedBottomY) {
    const hitAllDay = hitTestClipList(
      geometry.allDayClips,
      offsetX,
      offsetY,
      cssWidth,
      viewportStartMin,
      viewportSpanMin,
    );
    if (hitAllDay !== null) {
      return hitAllDay;
    }
    return { kind: "EMPTY_ALL_DAY", minute };
  }

  const contentY = offsetY + scrollTopPx;
  for (const row of geometry.trackRows) {
    if (contentY >= row.topY && contentY < row.topY + row.heightPx) {
      const hitClip = hitTestClipList(
        row.clips,
        offsetX,
        contentY,
        cssWidth,
        viewportStartMin,
        viewportSpanMin,
      );
      if (hitClip !== null) {
        return hitClip;
      }
      return { kind: "EMPTY_TRACK", track: row.track, minute };
    }
  }

  const lastRow = geometry.trackRows[geometry.trackRows.length - 1];
  if (lastRow !== undefined && contentY >= lastRow.topY + lastRow.heightPx) {
    return { kind: "EMPTY_TRACK", track: lastRow.track, minute };
  }
  return { kind: "OUTSIDE", minute };
}

function hitTestClipList(
  clips: readonly PositionedClip[],
  offsetX: number,
  targetY: number,
  cssWidth: number,
  viewportStartMin: number,
  viewportSpanMin: number,
): CanvasHitTarget | null {
  for (let i = clips.length - 1; i >= 0; i -= 1) {
    const clip = clips[i];
    if (clip === undefined) {
      continue;
    }
    if (targetY < clip.topY || targetY > clip.topY + clip.heightPx) {
      continue;
    }
    const rawX1 = minuteToCanvasX(
      clip.instance.startMin,
      cssWidth,
      viewportStartMin,
      viewportSpanMin,
    );
    const rawX2 = minuteToCanvasX(
      clip.instance.endMin,
      cssWidth,
      viewportStartMin,
      viewportSpanMin,
    );
    if (rawX2 <= 0.5 || rawX1 >= cssWidth - 0.5) {
      continue;
    }
    const x1 = rawX1;
    const x2 = Math.max(rawX1 + 8, rawX2);

    if (offsetX < x1 || offsetX > x2) {
      continue;
    }
    const width = x2 - x1;
    if (!clip.instance.sourceReadonly && width >= 22) {
      if (offsetX <= x1 + TRIM_HANDLE_HIT_PX) {
        return { kind: "CLIP_TRIM_START", clip };
      }
      if (offsetX >= x2 - TRIM_HANDLE_HIT_PX) {
        return { kind: "CLIP_TRIM_END", clip };
      }
    }
    return { kind: "CLIP_BODY", clip };
  }
  return null;
}

/**
 * Renders the 34px FCPX Panoramic Overview Navigator Bar with draggable/resizable Amber viewport lens.
 */
export function renderCalendarNavigatorMinimap(
  canvas: HTMLCanvasElement,
  props: NavigatorMinimapProps,
): void {
  const T = OBSIDIAN_CANVAS_TOKENS;
  const dpr = Math.max(1, props.devicePixelRatio || 1);
  const targetW = Math.max(1, Math.round(props.cssWidth * dpr));
  const targetH = Math.max(1, Math.round(props.cssHeight * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return;
  }

  ctx.save();
  ctx.scale(dpr, dpr);

  const w = props.cssWidth;
  const h = props.cssHeight;
  const panoEndMin = props.panoStartMin + props.panoSpanMin;
  const toX = (m: number): number =>
    ((m - props.panoStartMin) / Math.max(1, props.panoSpanMin)) * w;

  ctx.fillStyle = T.surfaces.minimapBed;
  ctx.fillRect(0, 0, w, h);

  const firstDay = dayIndexFromMin(props.panoStartMin);
  const lastDay = dayIndexFromMin(panoEndMin) + 1;
  let lastDayTextRightX = -100;

  ctx.font = T.fonts.minimapDay;
  for (let d = firstDay; d <= lastDay; d += 1) {
    const dayMin = d * MINUTES_PER_DAY;
    const x = toX(dayMin);
    const nextX = toX(dayMin + MINUTES_PER_DAY);
    if (nextX < 0 || x > w) {
      continue;
    }

    const wd = weekdayMondayZero(d);
    if (wd >= 5) {
      ctx.fillStyle = T.tints.weekendColumn;
      ctx.fillRect(x, 0, nextX - x, h);
    }
    if (d === props.todayDayIndex) {
      ctx.fillStyle = T.tints.todayMinimap;
      ctx.fillRect(x, 0, nextX - x, h);
    }

    ctx.strokeStyle = wd === 0 ? T.hairlines.minimapWeek : T.hairlines.minimapDay;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, 0);
    ctx.lineTo(Math.round(x) + 0.5, h);
    ctx.stroke();

    const labelX = Math.max(2, x + 3);
    if (
      (wd === 0 || d === props.todayDayIndex || nextX - x >= 46) &&
      labelX >= lastDayTextRightX + 10
    ) {
      const label = formatDayRulerLabelItalian(d, nextX - x < 68);
      const textW = ctx.measureText(label).width;
      if (labelX + textW <= w - 4) {
        ctx.fillStyle =
          d === props.todayDayIndex
            ? T.text.minimapToday
            : wd === 0
              ? T.text.minimapWeek
              : T.text.minimapDay;
        ctx.fillText(label, labelX, 10.5);
        lastDayTextRightX = labelX + textW;
      }
    }
  }

  // Miniaturized calibrated event bars
  const rows = Math.max(1, Math.min(6, props.trackCount));
  const areaTop = 14;
  const areaH = Math.max(10, h - areaTop - 3);
  const laneH = Math.max(2.5, Math.floor(areaH / rows));

  for (const c of props.clips) {
    if (c.endMin <= props.panoStartMin || c.startMin >= panoEndMin) {
      continue;
    }
    const cx1 = Math.max(0, toX(c.startMin));
    const cx2 = Math.min(w, toX(c.endMin));
    const cw = Math.max(2, cx2 - cx1);
    const rowIdx = Math.min(rows - 1, Math.max(0, c.trackIndex));
    const cy = areaTop + rowIdx * laneH;
    ctx.fillStyle = resolveTrackPalette(c.color).rail;
    ctx.globalAlpha = 0.88;
    fillRoundedRect(ctx, cx1, cy, cw, Math.max(2, laneH - 1), 1);
  }
  ctx.globalAlpha = 1;

  // Now marker on minimap
  if (props.nowEpochMin >= props.panoStartMin && props.nowEpochMin <= panoEndMin) {
    const nx = Math.round(toX(props.nowEpochMin)) + 0.5;
    ctx.strokeStyle = T.overlays.playheadRed;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(nx, 0);
    ctx.lineTo(nx, h);
    ctx.stroke();
  }

  // FCPX Amber Viewport Lens + dimmed outside curtains
  const lx1 = Math.max(0, Math.min(w - 10, toX(props.viewportStartMin)));
  const lx2 = Math.max(lx1 + 12, Math.min(w, toX(props.viewportStartMin + props.viewportSpanMin)));

  ctx.fillStyle = T.surfaces.minimapCurtain;
  if (lx1 > 0) {
    ctx.fillRect(0, 0, lx1, h);
  }
  if (lx2 < w) {
    ctx.fillRect(lx2, 0, w - lx2, h);
  }

  const lensW = Math.max(10, lx2 - lx1);
  ctx.strokeStyle = T.overlays.lensAmber;
  ctx.lineWidth = 1.5;
  strokeRoundedRect(ctx, lx1 + 0.75, 1.5, lensW - 1.5, h - 3, 4);

  // Tactile left & right lens resize grips with notches
  const gripW = 5;
  ctx.fillStyle = T.overlays.lensAmber;
  fillRoundedRect(ctx, lx1, 1, gripW, h - 2, 2);
  fillRoundedRect(ctx, Math.max(lx1 + gripW, lx2 - gripW), 1, gripW, h - 2, 2);

  ctx.fillStyle = T.overlays.lensGripNotch;
  const midY = Math.round(h / 2);
  ctx.fillRect(lx1 + 2, midY - 4, 1, 8);
  ctx.fillRect(Math.max(lx1 + gripW, lx2 - gripW) + 2, midY - 4, 1, 8);

  ctx.restore();
}

/**
 * High-DPI 60fps HTML5 Canvas 2D Horizontal Multi-Track Google Calendar + Obsidian Studio NLE Renderer.
 */
export function renderHorizontalCalendarCanvas(
  canvas: HTMLCanvasElement,
  props: HorizontalCalendarRenderProps,
): void {
  const T = OBSIDIAN_CANVAS_TOKENS;
  const dpr = Math.max(1, props.devicePixelRatio || 1);
  const targetW = Math.max(1, Math.round(props.cssWidth * dpr));
  const targetH = Math.max(1, Math.round(props.cssHeight * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return;
  }

  ctx.save();
  ctx.scale(dpr, dpr);

  const w = props.cssWidth;
  const h = props.cssHeight;
  const winStart = props.viewportStartMin;
  const winSpan = Math.max(1, props.viewportSpanMin);
  const winEnd = winStart + winSpan;
  const toX = (m: number): number => ((m - winStart) / winSpan) * w;

  const { geometry } = props;
  const pinnedBottomY = geometry.allDayTopY + geometry.allDayHeightPx;

  // Obsidian Timeline Bed (#090A0C)
  ctx.fillStyle = T.surfaces.timelineBed;
  ctx.fillRect(0, 0, w, h);

  const firstDay = dayIndexFromMin(winStart);
  const lastDay = dayIndexFromMin(winEnd) + 1;
  const pxPerHour = (w / winSpan) * MINUTES_PER_HOUR;
  const clockSpec = selectAdaptiveClockStep(pxPerHour);

  // =========================================================================
  // LAYER 1: Scrollable Multi-Track Calendar Lanes (clipped below sticky header)
  // =========================================================================
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, pinnedBottomY, w, Math.max(0, h - pinnedBottomY));
  ctx.clip();

  // 1a. Alternating Obsidian Track Backgrounds (#090A0C / #0D0F12)
  for (let idx = 0; idx < geometry.trackRows.length; idx += 1) {
    const row = geometry.trackRows[idx];
    if (row === undefined) {
      continue;
    }
    const drawY = row.topY - props.scrollTopPx;
    if (drawY + row.heightPx < pinnedBottomY || drawY > h) {
      continue;
    }
    ctx.fillStyle = idx % 2 === 0 ? T.surfaces.trackEven : T.surfaces.trackOdd;
    ctx.fillRect(0, drawY, w, row.heightPx);
  }

  // 1b. Vertical Weekend Tints, Off-Hours Night Bands (20:00-08:00), and Hour Grid Lines
  for (let d = firstDay; d <= lastDay; d += 1) {
    const dayStartMin = d * MINUTES_PER_DAY;
    const dayEndMin = dayStartMin + MINUTES_PER_DAY;
    if (dayEndMin <= winStart || dayStartMin >= winEnd) {
      continue;
    }
    const dx1 = toX(dayStartMin);
    const dx2 = toX(dayEndMin);
    const wd = weekdayMondayZero(d);

    if (wd >= 5) {
      ctx.fillStyle = T.tints.weekendColumn;
      ctx.fillRect(dx1, pinnedBottomY, dx2 - dx1, h - pinnedBottomY);
    }
    if (d === props.todayDayIndex) {
      ctx.fillStyle = T.tints.todayColumn;
      ctx.fillRect(dx1, pinnedBottomY, dx2 - dx1, h - pinnedBottomY);
    }

    if (winSpan <= 21 * MINUTES_PER_DAY) {
      const morningEndX = toX(dayStartMin + 8 * MINUTES_PER_HOUR);
      const eveningStartX = toX(dayStartMin + 20 * MINUTES_PER_HOUR);
      ctx.fillStyle = T.tints.nightBand;
      if (morningEndX > dx1) {
        ctx.fillRect(dx1, pinnedBottomY, morningEndX - dx1, h - pinnedBottomY);
      }
      if (dx2 > eveningStartX) {
        ctx.fillRect(eveningStartX, pinnedBottomY, dx2 - eveningStartX, h - pinnedBottomY);
      }
    }

    if (clockSpec.minorMin < MINUTES_PER_DAY) {
      for (let off = clockSpec.minorMin; off < MINUTES_PER_DAY; off += clockSpec.minorMin) {
        const tMin = dayStartMin + off;
        if (tMin <= winStart || tMin >= winEnd) {
          continue;
        }
        const gx = Math.round(toX(tMin)) + 0.5;
        const isMajor = off % clockSpec.labelMin === 0;
        ctx.strokeStyle = isMajor ? T.hairlines.gridMajor : T.hairlines.gridMinor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(gx, pinnedBottomY);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
    }

    const divX = Math.round(dx1) + 0.5;
    ctx.strokeStyle = wd === 0 ? T.hairlines.weekDivider : T.hairlines.dayDivider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(divX, pinnedBottomY);
    ctx.lineTo(divX, h);
    ctx.stroke();
  }

  // 1c. Track Horizontal Hairlines & Sub-Lane Guides
  for (const row of geometry.trackRows) {
    const drawY = row.topY - props.scrollTopPx;
    if (drawY + row.heightPx < pinnedBottomY || drawY > h) {
      continue;
    }
    if (row.laneCount > 1) {
      ctx.strokeStyle = T.hairlines.subLaneDash;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      for (let s = 1; s < row.laneCount; s += 1) {
        const sy = Math.round(drawY + 8 + s * 54) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    const bottomLineY = Math.round(drawY + row.heightPx) + 0.5;
    ctx.strokeStyle = T.hairlines.trackDivider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, bottomLineY);
    ctx.lineTo(w, bottomLineY);
    ctx.stroke();
  }

  // 1d. Timed Calendar Event Clip Cards (sorted per sub-lane for anti-collision side callouts)
  const queryNorm = props.searchQuery.trim().toLowerCase();
  for (const row of geometry.trackRows) {
    const rowDrawY = row.topY - props.scrollTopPx;
    if (rowDrawY + row.heightPx < pinnedBottomY || rowDrawY > h) {
      continue;
    }
    drawTrackClipsWithAntiCollision(ctx, row.clips, -props.scrollTopPx, toX, w, props, queryNorm);
  }

  // 1e. Ghost Draft Preview on Timed Track
  if (props.draftPreview !== null && !props.draftPreview.isAllDay) {
    const targetRow = geometry.trackRows.find((r) => r.track.id === props.draftPreview?.trackId);
    if (targetRow !== undefined) {
      drawDraftClipOverlay(
        ctx,
        props.draftPreview,
        targetRow.topY - props.scrollTopPx + 8,
        50,
        toX,
        w,
      );
    }
  }

  ctx.restore();

  // =========================================================================
  // LAYER 2: Sticky All-Day Banner Track (y = 48 .. pinnedBottomY)
  // =========================================================================
  ctx.fillStyle = T.surfaces.allDayBg;
  ctx.fillRect(0, geometry.allDayTopY, w, geometry.allDayHeightPx);

  for (let d = firstDay; d <= lastDay; d += 1) {
    const dayStartMin = d * MINUTES_PER_DAY;
    const dx = Math.round(toX(dayStartMin)) + 0.5;
    if (dx >= 0 && dx <= w) {
      ctx.strokeStyle =
        weekdayMondayZero(d) === 0 ? T.hairlines.weekDivider : T.hairlines.dayDivider;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(dx, geometry.allDayTopY);
      ctx.lineTo(dx, pinnedBottomY);
      ctx.stroke();
    }
  }

  drawTrackClipsWithAntiCollision(ctx, geometry.allDayClips, 0, toX, w, props, queryNorm);

  if (props.draftPreview !== null && props.draftPreview.isAllDay) {
    drawDraftClipOverlay(
      ctx,
      props.draftPreview,
      geometry.allDayTopY + 5,
      geometry.allDayHeightPx - 10,
      toX,
      w,
    );
  }

  ctx.strokeStyle = T.hairlines.allDayBottom;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, Math.round(pinnedBottomY) + 0.5);
  ctx.lineTo(w, Math.round(pinnedBottomY) + 0.5);
  ctx.stroke();

  // =========================================================================
  // LAYER 3: Sticky 2-Tier Obsidian Timecode Ruler (y = 0 .. 48)
  // =========================================================================
  const tier1H = 25;
  ctx.fillStyle = T.surfaces.rulerTier1Bg;
  ctx.fillRect(0, 0, w, tier1H);
  ctx.fillStyle = T.surfaces.rulerTier2Bg;
  ctx.fillRect(0, tier1H, w, geometry.rulerHeightPx - tier1H);

  let lastDayHeaderRightX = -100;
  let lastClockTickRightX = -100;
  const sampleDayPx = (w / winSpan) * MINUTES_PER_DAY;
  const compactMultiDayTier1 = sampleDayPx < 48;
  const todayRawX1 = toX(props.todayDayIndex * MINUTES_PER_DAY);
  const todayRawX2 = toX((props.todayDayIndex + 1) * MINUTES_PER_DAY);
  const todayAnchorX =
    todayRawX2 > 18 && todayRawX1 < w - 24
      ? Math.max(4, todayRawX1 + (compactMultiDayTier1 ? 4 : 7))
      : Number.POSITIVE_INFINITY;

  for (let d = firstDay; d <= lastDay; d += 1) {
    const dayStartMin = d * MINUTES_PER_DAY;
    const dayEndMin = dayStartMin + MINUTES_PER_DAY;
    if (dayEndMin <= winStart || dayStartMin >= winEnd) {
      continue;
    }
    const rawDx1 = toX(dayStartMin);
    const rawDx2 = toX(dayEndMin);
    const visibleDx1 = Math.max(0, rawDx1);
    const visibleW = Math.min(w, rawDx2) - visibleDx1;
    const dayPx = rawDx2 - rawDx1;
    const wd = weekdayMondayZero(d);
    const civil = civilFromDays(d);
    const isToday = d === props.todayDayIndex;

    if (isToday && visibleW > 0) {
      ctx.fillStyle = T.tints.todayRuler;
      ctx.fillRect(visibleDx1, 0, visibleW, tier1H);
    } else if (wd >= 5 && visibleW > 0) {
      ctx.fillStyle = T.tints.weekendRuler;
      ctx.fillRect(visibleDx1, 0, visibleW, tier1H);
    }

    if (rawDx1 >= 0 && rawDx1 <= w) {
      const rx = Math.round(rawDx1) + 0.5;
      const drawFullTier1Divider = !compactMultiDayTier1 || wd === 0 || civil.day === 1 || isToday;
      ctx.strokeStyle = wd === 0 ? T.hairlines.weekDivider : T.hairlines.dayDivider;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rx, drawFullTier1Divider ? 0 : tier1H);
      ctx.lineTo(rx, geometry.rulerHeightPx);
      ctx.stroke();
    }

    // Tier 1 Day Header + crisp OGGI pill with mathematical anti-collision across all zoom spans
    const padX = compactMultiDayTier1 ? 4 : 7;
    const headerX = visibleDx1 + padX;
    const shouldAttemptDayLabel = compactMultiDayTier1
      ? isToday || wd === 0 || civil.day === 1
      : visibleW >= 36;

    const rightCeilingBeforeToday =
      d < props.todayDayIndex && Number.isFinite(todayAnchorX) ? todayAnchorX - 8 : w - 4;
    const availableSpanBudget = compactMultiDayTier1
      ? Math.min(w - 4, rightCeilingBeforeToday) - headerX
      : Math.min(w - 4, rawDx2 - 4) - headerX;

    if (
      shouldAttemptDayLabel &&
      availableSpanBudget >= (isToday ? 28 : 22) &&
      headerX >= lastDayHeaderRightX + 6
    ) {
      if (isToday && dayPx < 92) {
        ctx.font = T.fonts.rulerTodayPill;
        const compactPillText = availableSpanBudget >= 46 ? `OGGI ${civil.day}` : "OGGI";
        const pillTextW = ctx.measureText(compactPillText).width;
        const pillW = pillTextW + 10;
        if (pillW <= availableSpanBudget + 2) {
          ctx.fillStyle = T.overlays.todayPillBg;
          fillRoundedRect(ctx, headerX, 5.5, pillW, 14, 3.5);
          ctx.fillStyle = T.overlays.todayPillText;
          ctx.fillText(compactPillText, headerX + 5, 15.5);
          lastDayHeaderRightX = headerX + pillW;
        }
      } else {
        const baseLabel =
          (dayPx >= 96 && availableSpanBudget >= 62) || compactMultiDayTier1
            ? formatDayRulerLabelItalian(d, false)
            : formatDayRulerLabelItalian(d, true);

        ctx.font = isToday ? T.fonts.rulerDayToday : T.fonts.rulerDay;
        ctx.fillStyle = isToday
          ? T.text.rulerToday
          : wd >= 5
            ? T.text.rulerWeekend
            : T.text.rulerDay;

        let pillReserve = 0;
        let pillW = 0;
        const pillText = "OGGI";
        if (isToday) {
          ctx.save();
          ctx.font = T.fonts.rulerTodayPill;
          pillW = ctx.measureText(pillText).width + 10;
          ctx.restore();
          if (availableSpanBudget >= pillW + 30) {
            pillReserve = pillW + 6;
          }
        }

        const drawnW = drawClippedText(
          ctx,
          baseLabel,
          headerX,
          16.5,
          Math.max(16, availableSpanBudget - pillReserve),
        );
        let rightEdge = headerX + drawnW;

        if (isToday && pillReserve > 0 && drawnW > 0) {
          const pillX = rightEdge + 6;
          ctx.font = T.fonts.rulerTodayPill;
          ctx.fillStyle = T.overlays.todayPillBg;
          fillRoundedRect(ctx, pillX, 5.5, pillW, 14, 3.5);
          ctx.fillStyle = T.overlays.todayPillText;
          ctx.fillText(pillText, pillX + 5, 15.5);
          rightEdge = pillX + pillW;
        }
        if (drawnW > 0) {
          lastDayHeaderRightX = rightEdge;
        }
      }
    }

    // Tier 2 Tabular Clock Ticks & Labels (or Tabular Day Numbers at Month/Multi-Week Zoom)
    if (clockSpec.minorMin < MINUTES_PER_DAY) {
      ctx.font = T.fonts.rulerClock;
      for (let off = 0; off < MINUTES_PER_DAY; off += clockSpec.minorMin) {
        const tMin = dayStartMin + off;
        if (tMin < winStart || tMin > winEnd) {
          continue;
        }
        const tx = Math.round(toX(tMin)) + 0.5;
        const isLabeled = off % clockSpec.labelMin === 0;
        ctx.strokeStyle = isLabeled ? T.hairlines.rulerTickMajor : T.hairlines.rulerTickMinor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tx, isLabeled ? tier1H + 3 : tier1H + 14);
        ctx.lineTo(tx, geometry.rulerHeightPx);
        ctx.stroke();

        if (isLabeled) {
          const hr = Math.floor(off / 60);
          const mn = off % 60;
          const label = formatHHMM(hr, mn);
          const labelW = ctx.measureText(label).width;
          const lx = tx + 4;
          if (lx >= lastClockTickRightX + 10 && lx + labelW + 4 <= w) {
            ctx.fillStyle = off === 0 ? T.text.rulerClockMajor : T.text.rulerClockMinor;
            ctx.fillText(label, lx, geometry.rulerHeightPx - 6.5);
            lastClockTickRightX = lx + labelW;
          }
        }
      }
    } else if (visibleW >= 14) {
      ctx.font = T.fonts.rulerClock;
      const dayNum = String(civil.day).padStart(2, "0");
      const labelW = ctx.measureText(dayNum).width;
      const lx =
        rawDx1 >= 0 ? rawDx1 + Math.max(3, Math.min(6, (dayPx - labelW) / 2)) : visibleDx1 + 3;
      if (lx >= lastClockTickRightX + 5 && lx + labelW + 3 <= Math.min(w, rawDx2 + 2)) {
        ctx.fillStyle = isToday
          ? T.text.rulerToday
          : wd === 0
            ? T.text.rulerClockMajor
            : T.text.rulerClockMinor;
        ctx.fillText(dayNum, lx, geometry.rulerHeightPx - 6.5);
        lastClockTickRightX = lx + labelW;
      }
    }
  }

  // Ruler hairlines
  ctx.strokeStyle = T.hairlines.rulerSeparator;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, tier1H + 0.5);
  ctx.lineTo(w, tier1H + 0.5);
  ctx.moveTo(0, geometry.rulerHeightPx - 0.5);
  ctx.lineTo(w, geometry.rulerHeightPx - 0.5);
  ctx.stroke();

  // =========================================================================
  // LAYER 4: Global NLE Overlays (Magnetic Snap Guide, Geometric Playhead, Skimmer HUD)
  // =========================================================================
  if (
    props.activeSnapEdgeMin !== null &&
    props.activeSnapEdgeMin >= winStart &&
    props.activeSnapEdgeMin <= winEnd
  ) {
    const sx = Math.round(toX(props.activeSnapEdgeMin)) + 0.5;
    ctx.strokeStyle = T.overlays.snapAmber;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx, tier1H);
    ctx.lineTo(sx, h);
    ctx.stroke();
  }

  // Geometric NLE Playhead for Live "Adesso"
  if (props.nowEpochMin >= winStart && props.nowEpochMin <= winEnd) {
    const nx = Math.round(toX(props.nowEpochMin)) + 0.5;

    ctx.strokeStyle = T.overlays.playheadGlow;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(nx, tier1H + 4);
    ctx.lineTo(nx, h);
    ctx.stroke();

    ctx.strokeStyle = T.overlays.playheadRed;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(nx, tier1H + 2);
    ctx.lineTo(nx, h);
    ctx.stroke();

    // Precision geometric pentagon playhead cap
    ctx.fillStyle = T.overlays.playheadRed;
    ctx.beginPath();
    ctx.moveTo(nx - 5.5, tier1H - 2);
    ctx.lineTo(nx + 5.5, tier1H - 2);
    ctx.lineTo(nx + 5.5, tier1H + 3.5);
    ctx.lineTo(nx, tier1H + 9);
    ctx.lineTo(nx - 5.5, tier1H + 3.5);
    ctx.closePath();
    ctx.fill();
  }

  // FCPX Skimmer Line + Smoothed Floating HUD Timecode Pill
  if (props.skimmerMin !== null && props.skimmerMin >= winStart && props.skimmerMin <= winEnd) {
    const isBlade = props.activeTool === "BLADE";
    const skX = Math.round(toX(props.skimmerMin)) + 0.5;
    ctx.strokeStyle = isBlade ? T.overlays.skimmerBladeLine : T.overlays.skimmerLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(skX, tier1H);
    ctx.lineTo(skX, h);
    ctx.stroke();

    const badgeText = props.liveHUDLabel ?? formatSkimmerBadgeItalian(props.skimmerMin);
    ctx.font = T.fonts.skimmerHud;
    const textW = ctx.measureText(badgeText).width;
    const iconLeadPx = isBlade && props.liveHUDLabel === null ? 14 : 0;
    const pillW = textW + iconLeadPx + 16;
    const pillH = 19;
    const pillX = Math.max(4, Math.min(w - pillW - 4, skX - pillW / 2));
    const pillY = tier1H + 2;

    ctx.fillStyle = isBlade ? T.overlays.skimmerBladePillBg : T.overlays.skimmerPillBg;
    fillRoundedRect(ctx, pillX, pillY, pillW, pillH, 5.5);

    // Top 1px inner sheen on HUD pill
    ctx.save();
    clipRoundedRect(ctx, pillX, pillY, pillW, pillH, 5.5);
    ctx.fillStyle = T.overlays.skimmerPillTopHighlight;
    ctx.fillRect(pillX, pillY, pillW, 1);
    ctx.restore();

    ctx.strokeStyle = isBlade ? T.overlays.skimmerBladePillBorder : T.overlays.skimmerPillBorder;
    ctx.lineWidth = 1;
    strokeRoundedRect(ctx, pillX, pillY, pillW, pillH, 5.5);

    if (iconLeadPx > 0) {
      drawVectorBladeGlyph(ctx, pillX + 8, pillY + 4.5, T.overlays.skimmerPillText);
    }

    ctx.fillStyle = T.overlays.skimmerPillText;
    ctx.fillText(badgeText, pillX + 8 + iconLeadPx, pillY + 13);
  }

  ctx.restore();
}

function drawTrackClipsWithAntiCollision(
  ctx: CanvasRenderingContext2D,
  clips: readonly PositionedClip[],
  yOffset: number,
  toX: (m: number) => number,
  canvasWidth: number,
  props: HorizontalCalendarRenderProps,
  queryNorm: string,
): void {
  const byLane = new Map<number, PositionedClip[]>();
  for (const c of clips) {
    const arr = byLane.get(c.subLane) ?? [];
    arr.push(c);
    byLane.set(c.subLane, arr);
  }

  for (const laneClips of byLane.values()) {
    laneClips.sort((a, b) => a.instance.startMin - b.instance.startMin);
    let lastCalloutRightX = -100;
    for (let i = 0; i < laneClips.length; i += 1) {
      const cur = laneClips[i];
      if (cur === undefined) {
        continue;
      }
      const next = laneClips[i + 1];
      const nextClipX =
        next !== undefined ? Math.min(canvasWidth, toX(next.instance.startMin)) : canvasWidth;
      lastCalloutRightX = drawEventClipCard(
        ctx,
        cur,
        yOffset,
        toX,
        canvasWidth,
        props,
        queryNorm,
        nextClipX,
        lastCalloutRightX,
      );
    }
  }
}

function drawEventClipCard(
  ctx: CanvasRenderingContext2D,
  clip: PositionedClip,
  yOffset: number,
  toX: (m: number) => number,
  canvasWidth: number,
  props: HorizontalCalendarRenderProps,
  queryNorm: string,
  nextSameLaneClipX: number,
  prevCalloutRightX: number,
): number {
  const T = OBSIDIAN_CANVAS_TOKENS;
  const { instance } = clip;
  const rawX1 = toX(instance.startMin);
  const rawX2 = toX(instance.endMin);
  if (rawX2 <= 0.5 || rawX1 >= canvasWidth - 0.5) {
    return prevCalloutRightX;
  }

  const x1 = Math.max(-2, rawX1);
  const x2 = Math.min(canvasWidth + 2, Math.max(rawX1 + 6, rawX2));
  const width = Math.max(5, x2 - x1 - 1.5);
  const fullClipWidth = Math.max(5, Math.max(rawX1 + 6, rawX2) - rawX1 - 1.5);
  const y = clip.topY + yOffset;
  const height = clip.heightPx;
  const cardX = x1 + 0.75;

  const palette = resolveTrackPalette(clip.trackColor);
  const isSelected = props.selectedEventId === instance.masterEventId;
  const isHovered = props.hoveredInstanceId === instance.instanceId;
  const matchesSearch =
    queryNorm.length === 0 ||
    instance.title.toLowerCase().includes(queryNorm) ||
    instance.location.toLowerCase().includes(queryNorm) ||
    instance.description.toLowerCase().includes(queryNorm) ||
    instance.attendees.some((a) => a.toLowerCase().includes(queryNorm));

  ctx.save();
  if (!matchesSearch) {
    ctx.globalAlpha = 0.22;
  }

  // Calibrated WCAG-verified clip card surface
  ctx.fillStyle = isSelected ? palette.fillSelected : isHovered ? palette.fillHover : palette.fill;
  fillRoundedRect(ctx, cardX, y, width, height, CLIP_RADIUS_PX);

  ctx.save();
  clipRoundedRect(ctx, cardX, y, width, height, CLIP_RADIUS_PX);

  // 3.5px Calibrated Vertical Accent Rail
  ctx.fillStyle = palette.rail;
  ctx.fillRect(cardX, y, CLIP_RAIL_WIDTH_PX, height);

  // 1px Top Inner Highlight Sheen
  ctx.fillStyle = T.overlays.clipTopHighlight;
  ctx.fillRect(cardX + CLIP_RAIL_WIDTH_PX, y, Math.max(0, width - CLIP_RAIL_WIDTH_PX), 1);

  // Tactile '[' and ']' Trim Handles with Double Notch when hovered or selected in SELECT mode
  const showTrimHandles =
    props.activeTool === "SELECT" &&
    !instance.sourceReadonly &&
    (isSelected || isHovered) &&
    width >= 30;

  if (showTrimHandles) {
    const gripW = 7;
    ctx.fillStyle = hexToRgba(palette.rail, 0.34);
    ctx.fillRect(cardX, y, gripW, height);
    ctx.fillRect(cardX + width - gripW, y, gripW, height);

    ctx.fillStyle = T.overlays.trimHandleOverlay;
    ctx.fillRect(cardX + gripW - 1, y, 1, height);
    ctx.fillRect(cardX + width - gripW, y, 1, height);

    const midY = Math.round(y + height / 2);
    const notchH = Math.min(10, Math.max(6, height - 10));
    const notchTop = midY - Math.floor(notchH / 2);
    ctx.fillStyle = T.overlays.trimHandleNotch;
    // Left '[' double notch
    ctx.fillRect(cardX + 2, notchTop, 1, notchH);
    ctx.fillRect(cardX + 4, notchTop, 1, notchH);
    // Right ']' double notch
    ctx.fillRect(cardX + width - 5, notchTop, 1, notchH);
    ctx.fillRect(cardX + width - 3, notchTop, 1, notchH);
  }

  // Crisp WCAG AAA/AA Typography inside clip card vs. anti-collision lateral callout (right-preferred, left-fallback) for narrow pills
  const compactCardPad = width < 56;
  const textPadLeft = showTrimHandles ? 9.5 : compactCardPad ? 6.5 : 7.5;
  const textPadRight = showTrimHandles ? 8.5 : compactCardPad ? 3 : 4;
  const maxTextW = Math.max(0, width - textPadLeft - textPadRight);
  const nominalInternalTextW = Math.max(0, fullClipWidth - (fullClipWidth < 56 ? 9.5 : 11.5));
  const minCalloutW = Math.max(
    LATERAL_CALLOUT_MIN_SIDE_WIDTH_PX,
    nominalInternalTextW + LATERAL_CALLOUT_MIN_ADVANTAGE_PX,
  );

  const isNarrowTimedPill =
    !instance.isAllDay &&
    fullClipWidth < LATERAL_CALLOUT_MAX_CLIP_WIDTH_PX &&
    width < LATERAL_CALLOUT_MAX_CLIP_WIDTH_PX;

  const rightCalloutStartX = cardX + width + 6;
  const rightBoundX = Math.min(canvasWidth, nextSameLaneClipX) - 6;
  const rightAvailableW =
    isNarrowTimedPill && rightCalloutStartX >= 4 && rightCalloutStartX >= prevCalloutRightX + 6
      ? Math.min(184, Math.max(0, rightBoundX - rightCalloutStartX))
      : 0;
  const useRightCallout = rightAvailableW >= minCalloutW;

  const leftCalloutEndX = cardX - 5;
  const leftBoundX = Math.max(4, prevCalloutRightX + 6);
  const leftAvailableW =
    isNarrowTimedPill && !useRightCallout && leftCalloutEndX <= canvasWidth - 4
      ? Math.min(184, Math.max(0, leftCalloutEndX - leftBoundX))
      : 0;
  const useLeftCallout = !useRightCallout && leftAvailableW >= minCalloutW;
  const useLateralCallout = useRightCallout || useLeftCallout;

  if (useLateralCallout && instance.recurrence !== "NONE" && width >= 20) {
    const glyphX = cardX + CLIP_RAIL_WIDTH_PX + Math.max(2, (width - CLIP_RAIL_WIDTH_PX - 9) / 2);
    drawVectorRepeatGlyph(ctx, glyphX, y + Math.round(height / 2) - 4.5, palette.textSecondary);
  }

  if (!useLateralCallout && maxTextW >= 16) {
    const hasRecurrence = instance.recurrence !== "NONE";
    const iconOffset = hasRecurrence && maxTextW >= 34 ? 12 : 0;

    if (instance.isAllDay || height <= 28) {
      if (iconOffset > 0) {
        drawVectorRepeatGlyph(ctx, cardX + textPadLeft, y + 6, palette.textSecondary);
      }
      ctx.font = T.fonts.clipTitleAllDay;
      ctx.fillStyle = palette.textPrimary;
      const allDayLabel =
        instance.location.length > 0 && maxTextW > 145
          ? `${instance.title}  •  ${instance.location}`
          : instance.title;
      drawClippedText(
        ctx,
        allDayLabel,
        cardX + textPadLeft + iconOffset,
        y + 15,
        maxTextW - iconOffset,
      );
    } else {
      ctx.font = T.fonts.clipMeta;
      const fullTimeStr = formatEventTimeRangeItalian(instance.startMin, instance.endMin, false);
      const startOnlyStr = formatTimeOnlyMin(instance.startMin);
      let metaLine: string | null = null;
      if (ctx.measureText(fullTimeStr).width <= maxTextW) {
        metaLine = fullTimeStr;
        if (instance.location.length > 0 && maxTextW >= 120) {
          metaLine += `  •  ${instance.location}`;
        }
        if (instance.attendees.length > 0 && maxTextW >= 186) {
          metaLine += `  •  ${instance.attendees.length} inv.`;
        }
      } else if (ctx.measureText(startOnlyStr).width <= maxTextW) {
        metaLine = startOnlyStr;
      }

      const titleBaselineY = metaLine !== null ? y + 18.5 : y + Math.round(height / 2) + 4;
      if (iconOffset > 0) {
        drawVectorRepeatGlyph(
          ctx,
          cardX + textPadLeft,
          metaLine !== null ? y + 8.5 : y + Math.round(height / 2) - 5,
          palette.textSecondary,
        );
      }
      ctx.font = T.fonts.clipTitle;
      ctx.fillStyle = palette.textPrimary;
      drawClippedText(
        ctx,
        instance.title,
        cardX + textPadLeft + iconOffset,
        titleBaselineY,
        maxTextW - iconOffset,
      );

      if (metaLine !== null) {
        ctx.font = T.fonts.clipMeta;
        ctx.fillStyle = palette.textSecondary;
        drawClippedText(ctx, metaLine, cardX + textPadLeft, y + 35.5, maxTextW);
      }
    }
  }

  // Blade Split Dashed Cut Line on targeted clip
  if (
    props.bladePreview !== null &&
    props.bladePreview.instanceId === instance.instanceId &&
    props.bladePreview.cutMin > instance.startMin &&
    props.bladePreview.cutMin < instance.endMin
  ) {
    const cutX = Math.round(toX(props.bladePreview.cutMin)) + 0.5;
    ctx.strokeStyle = T.overlays.bladeCutDash;
    ctx.lineWidth = 1.75;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(cutX, y);
    ctx.lineTo(cutX, y + height);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();

  // Outer Border & Crisp Selection Ring
  if (isSelected) {
    ctx.strokeStyle = T.overlays.selectionOuterHalo;
    ctx.lineWidth = 3;
    strokeRoundedRect(ctx, cardX, y, width, height, CLIP_RADIUS_PX);
    ctx.strokeStyle = T.overlays.selectionRing;
    ctx.lineWidth = 1.75;
    strokeRoundedRect(ctx, cardX, y, width, height, CLIP_RADIUS_PX);
  } else if (queryNorm.length > 0 && matchesSearch) {
    ctx.strokeStyle = T.overlays.searchMatchRing;
    ctx.lineWidth = 1.75;
    strokeRoundedRect(ctx, cardX, y, width, height, CLIP_RADIUS_PX);
  } else {
    ctx.strokeStyle = isHovered ? palette.rail : palette.border;
    ctx.lineWidth = 1;
    strokeRoundedRect(ctx, cardX, y, width, height, CLIP_RADIUS_PX);
  }

  // Anti-collision lateral callout (right-side preferred, left-side fallback near right edge or right neighbor)
  let updatedCalloutRightX = Math.max(prevCalloutRightX, cardX + width);
  if (useRightCallout) {
    ctx.font = isSelected ? T.fonts.calloutTitleSelected : T.fonts.calloutTitle;
    ctx.fillStyle = isSelected ? T.text.calloutSelected : T.text.calloutPrimary;
    const wTitle = drawClippedText(
      ctx,
      instance.title,
      rightCalloutStartX,
      y + 19,
      rightAvailableW,
    );

    ctx.font = T.fonts.calloutClock;
    ctx.fillStyle = T.text.calloutSecondary;
    const fullTimeRange = formatEventTimeRangeItalian(instance.startMin, instance.endMin, false);
    const timeRange =
      ctx.measureText(fullTimeRange).width <= rightAvailableW
        ? fullTimeRange
        : formatTimeOnlyMin(instance.startMin);
    const wClock = drawClippedText(ctx, timeRange, rightCalloutStartX, y + 34.5, rightAvailableW);
    updatedCalloutRightX = Math.max(
      updatedCalloutRightX,
      rightCalloutStartX + Math.max(wTitle, wClock),
    );
  } else if (useLeftCallout) {
    ctx.font = isSelected ? T.fonts.calloutTitleSelected : T.fonts.calloutTitle;
    ctx.fillStyle = isSelected ? T.text.calloutSelected : T.text.calloutPrimary;
    drawRightAlignedClippedText(ctx, instance.title, leftCalloutEndX, y + 19, leftAvailableW);

    ctx.font = T.fonts.calloutClock;
    ctx.fillStyle = T.text.calloutSecondary;
    const fullTimeRange = formatEventTimeRangeItalian(instance.startMin, instance.endMin, false);
    const timeRange =
      ctx.measureText(fullTimeRange).width <= leftAvailableW
        ? fullTimeRange
        : formatTimeOnlyMin(instance.startMin);
    drawRightAlignedClippedText(ctx, timeRange, leftCalloutEndX, y + 34.5, leftAvailableW);
  }

  ctx.restore();
  return updatedCalloutRightX;
}

function drawDraftClipOverlay(
  ctx: CanvasRenderingContext2D,
  draft: DraftEventPreview,
  y: number,
  height: number,
  toX: (m: number) => number,
  canvasWidth: number,
): void {
  const T = OBSIDIAN_CANVAS_TOKENS;
  const palette = resolveTrackPalette(draft.color);
  const x1 = Math.max(0, toX(draft.startMin));
  const x2 = Math.min(canvasWidth, Math.max(x1 + 8, toX(draft.endMin)));
  const width = Math.max(6, x2 - x1);

  ctx.save();
  ctx.fillStyle = hexToRgba(palette.rail, 0.24);
  fillRoundedRect(ctx, x1, y, width, height, CLIP_RADIUS_PX);

  ctx.strokeStyle = palette.rail;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 3]);
  strokeRoundedRect(ctx, x1, y, width, height, CLIP_RADIUS_PX);
  ctx.setLineDash([]);

  const durLabel = formatDurationBadgeItalian(draft.endMin - draft.startMin);
  const rangeLabel = `${formatEventTimeRangeItalian(draft.startMin, draft.endMin, draft.isAllDay)} (${durLabel})`;
  if (width >= 48) {
    ctx.font = T.fonts.draftLabel;
    ctx.fillStyle = T.text.draftLabel;
    drawClippedText(
      ctx,
      `Nuovo evento • ${rangeLabel}`,
      x1 + 8,
      y + Math.min(20, height - 6),
      width - 14,
    );
  }
  ctx.restore();
}

function drawVectorRepeatGlyph(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  strokeColor: string,
): void {
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1.35;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.arc(x + 4.5, y + 4.5, 3.5, -Math.PI * 0.75, Math.PI * 0.65);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 6.8, y + 0.8);
  ctx.lineTo(x + 8.3, y + 2.3);
  ctx.lineTo(x + 6.3, y + 3.1);
  ctx.stroke();
  ctx.restore();
}

function drawVectorBladeGlyph(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  strokeColor: string,
): void {
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1.3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(x + 2.2, y + 2.5, 1.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + 2.2, y + 7.5, 1.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 3.6, y + 3.3);
  ctx.lineTo(x + 9.2, y + 7.8);
  ctx.moveTo(x + 3.6, y + 6.7);
  ctx.lineTo(x + 9.2, y + 2.2);
  ctx.stroke();
  ctx.restore();
}

function selectAdaptiveClockStep(pxPerHour: number): {
  readonly minorMin: number;
  readonly labelMin: number;
} {
  if (pxPerHour >= 140) {
    return { minorMin: 15, labelMin: 30 };
  }
  if (pxPerHour >= 60) {
    return { minorMin: 30, labelMin: 60 };
  }
  if (pxPerHour >= 28) {
    return { minorMin: 60, labelMin: 120 };
  }
  if (pxPerHour >= 14) {
    return { minorMin: 60, labelMin: 180 };
  }
  if (pxPerHour >= 7) {
    return { minorMin: 180, labelMin: 360 };
  }
  if (pxPerHour >= 3.5) {
    return { minorMin: 360, labelMin: 720 };
  }
  return { minorMin: MINUTES_PER_DAY, labelMin: MINUTES_PER_DAY };
}

function clipTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): { readonly clipped: string; readonly width: number } | null {
  if (maxWidth <= 4 || text.length === 0) {
    return null;
  }
  const fullW = ctx.measureText(text).width;
  if (fullW <= maxWidth) {
    return { clipped: text, width: fullW };
  }
  const ellipsis = "...";
  const ellW = ctx.measureText(ellipsis).width;
  if (ellW > maxWidth) {
    return null;
  }

  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = `${text.slice(0, mid).trimEnd()}${ellipsis}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  if (lo === 0) {
    return null;
  }
  const clipped = `${text.slice(0, lo).trimEnd()}${ellipsis}`;
  return { clipped, width: ctx.measureText(clipped).width };
}

function drawClippedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
): number {
  const fit = clipTextToWidth(ctx, text, maxWidth);
  if (fit === null) {
    return 0;
  }
  ctx.fillText(fit.clipped, x, y);
  return fit.width;
}

function drawRightAlignedClippedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  rightEndX: number,
  y: number,
  maxWidth: number,
): number {
  const fit = clipTextToWidth(ctx, text, maxWidth);
  if (fit === null) {
    return 0;
  }
  ctx.fillText(fit.clipped, rightEndX - fit.width, y);
  return fit.width;
}

function fillRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
}

function strokeRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.stroke();
}

function clipRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.clip();
}
