import type { CalendarTrack, NleToolMode } from "../../domain/calendarModel";
import {
  dayIndexFromMin,
  formatDayRulerLabelItalian,
  formatDurationBadgeItalian,
  formatEventTimeRangeItalian,
  formatHHMM,
  formatSkimmerBadgeItalian,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  weekdayMondayZero,
} from "../../domain/civilTime";
import type { MultiTrackLayoutGeometry, PositionedClip } from "../../domain/trackLayout";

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
  // Anchor panoramic window in 7-day steps so dragging smoothly within a week doesn't jitter the minimap background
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

  // Sticky All-Day Lane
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

  // Scrollable Timed Calendar Tracks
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
  // Iterate in reverse so topmost drawn clip wins if visual min-width clamps touch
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
 * Renders the top 34px FCPX Panoramic Overview Navigator Bar with draggable/resizable viewport lens.
 */
export function renderCalendarNavigatorMinimap(
  canvas: HTMLCanvasElement,
  props: NavigatorMinimapProps,
): void {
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

  ctx.fillStyle = "#0a0d12";
  ctx.fillRect(0, 0, w, h);

  const firstDay = dayIndexFromMin(props.panoStartMin);
  const lastDay = dayIndexFromMin(panoEndMin) + 1;
  let lastDayTextRightX = -100;

  ctx.font = "600 9.5px system-ui, -apple-system, sans-serif";
  for (let d = firstDay; d <= lastDay; d += 1) {
    const dayMin = d * MINUTES_PER_DAY;
    const x = toX(dayMin);
    const nextX = toX(dayMin + MINUTES_PER_DAY);
    if (nextX < 0 || x > w) {
      continue;
    }

    const wd = weekdayMondayZero(d);
    if (wd >= 5) {
      ctx.fillStyle = "rgba(30, 41, 59, 0.26)";
      ctx.fillRect(x, 0, nextX - x, h);
    }
    if (d === props.todayDayIndex) {
      ctx.fillStyle = "rgba(59, 130, 246, 0.16)";
      ctx.fillRect(x, 0, nextX - x, h);
    }

    ctx.strokeStyle = wd === 0 ? "#2d3a4d" : "#18202c";
    ctx.lineWidth = wd === 0 ? 1.2 : 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, 0);
    ctx.lineTo(Math.round(x) + 0.5, h);
    ctx.stroke();

    if (
      (wd === 0 || d === props.todayDayIndex || nextX - x >= 44) &&
      x + 3 >= lastDayTextRightX + 8
    ) {
      const label = formatDayRulerLabelItalian(d, nextX - x < 64);
      ctx.fillStyle = d === props.todayDayIndex ? "#60a5fa" : wd === 0 ? "#cbd5e1" : "#64748b";
      ctx.fillText(label, x + 3, 10);
      lastDayTextRightX = x + 3 + ctx.measureText(label).width;
    }
  }

  // Miniaturized colored event bars
  const rows = Math.max(1, Math.min(6, props.trackCount));
  const areaTop = 13;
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
    ctx.fillStyle = c.color;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(cx1, cy, cw, Math.max(2, laneH - 1));
  }
  ctx.globalAlpha = 1;

  // Now marker on minimap
  if (props.nowEpochMin >= props.panoStartMin && props.nowEpochMin <= panoEndMin) {
    const nx = Math.round(toX(props.nowEpochMin)) + 0.5;
    ctx.strokeStyle = "#f43f5e";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(nx, 0);
    ctx.lineTo(nx, h);
    ctx.stroke();
  }

  // Amber FCPX Viewport Lens + dim outside curtains
  const lx1 = Math.max(0, Math.min(w - 6, toX(props.viewportStartMin)));
  const lx2 = Math.max(lx1 + 10, Math.min(w, toX(props.viewportStartMin + props.viewportSpanMin)));

  ctx.fillStyle = "rgba(5, 8, 12, 0.52)";
  if (lx1 > 0) {
    ctx.fillRect(0, 0, lx1, h);
  }
  if (lx2 < w) {
    ctx.fillRect(lx2, 0, w - lx2, h);
  }

  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(lx1 + 0.75, 1.5, Math.max(6, lx2 - lx1 - 1.5), h - 3);

  // Left & right lens resize grips
  ctx.fillStyle = "#f59e0b";
  ctx.fillRect(lx1, 1, 4, h - 2);
  ctx.fillRect(Math.max(lx1 + 4, lx2 - 4), 1, 4, h - 2);

  ctx.restore();
}

/**
 * High-DPI 60fps HTML5 Canvas 2D Horizontal Multi-Track Google Calendar + FCPX Timeline Renderer.
 */
export function renderHorizontalCalendarCanvas(
  canvas: HTMLCanvasElement,
  props: HorizontalCalendarRenderProps,
): void {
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

  // Base dark NLE background
  ctx.fillStyle = "#0e131a";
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

  // 1a. Track Horizontal Backgrounds
  for (let idx = 0; idx < geometry.trackRows.length; idx += 1) {
    const row = geometry.trackRows[idx];
    if (row === undefined) {
      continue;
    }
    const drawY = row.topY - props.scrollTopPx;
    if (drawY + row.heightPx < pinnedBottomY || drawY > h) {
      continue;
    }
    ctx.fillStyle = idx % 2 === 0 ? "#111720" : "#0e131b";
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
      ctx.fillStyle = "rgba(30, 41, 59, 0.20)";
      ctx.fillRect(dx1, pinnedBottomY, dx2 - dx1, h - pinnedBottomY);
    }
    if (d === props.todayDayIndex) {
      ctx.fillStyle = "rgba(59, 130, 246, 0.05)";
      ctx.fillRect(dx1, pinnedBottomY, dx2 - dx1, h - pinnedBottomY);
    }

    // Subtle night shading [00:00..08:00) and [20:00..24:00) when zoomed closer than 21 days
    if (winSpan <= 21 * MINUTES_PER_DAY) {
      const morningEndX = toX(dayStartMin + 8 * MINUTES_PER_HOUR);
      const eveningStartX = toX(dayStartMin + 20 * MINUTES_PER_HOUR);
      ctx.fillStyle = "rgba(6, 9, 14, 0.34)";
      if (morningEndX > dx1) {
        ctx.fillRect(dx1, pinnedBottomY, morningEndX - dx1, h - pinnedBottomY);
      }
      if (dx2 > eveningStartX) {
        ctx.fillRect(eveningStartX, pinnedBottomY, dx2 - eveningStartX, h - pinnedBottomY);
      }
    }

    // Intra-day vertical clock grid lines
    if (clockSpec.minorMin < MINUTES_PER_DAY) {
      for (let off = clockSpec.minorMin; off < MINUTES_PER_DAY; off += clockSpec.minorMin) {
        const tMin = dayStartMin + off;
        if (tMin <= winStart || tMin >= winEnd) {
          continue;
        }
        const gx = Math.round(toX(tMin)) + 0.5;
        const isMajor = off % clockSpec.labelMin === 0;
        ctx.strokeStyle = isMajor ? "#1e2734" : "#161d27";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(gx, pinnedBottomY);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
    }

    // Midnight Day Divider Line
    const divX = Math.round(dx1) + 0.5;
    ctx.strokeStyle = wd === 0 ? "#37475e" : "#273344";
    ctx.lineWidth = wd === 0 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(divX, pinnedBottomY);
    ctx.lineTo(divX, h);
    ctx.stroke();
  }

  // 1c. Track Horizontal Dividers & Subtle Sub-Lane Guides
  for (const row of geometry.trackRows) {
    const drawY = row.topY - props.scrollTopPx;
    if (drawY + row.heightPx < pinnedBottomY || drawY > h) {
      continue;
    }
    if (row.laneCount > 1) {
      ctx.strokeStyle = "rgba(48, 58, 74, 0.35)";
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
    ctx.strokeStyle = "#222c3a";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, bottomLineY);
    ctx.lineTo(w, bottomLineY);
    ctx.stroke();
  }

  // 1d. Timed Calendar Event Clips (compute next clip X per sub-lane for collision-free side labels at wide zoom)
  const queryNorm = props.searchQuery.trim().toLowerCase();
  for (const row of geometry.trackRows) {
    const rowDrawY = row.topY - props.scrollTopPx;
    if (rowDrawY + row.heightPx < pinnedBottomY || rowDrawY > h) {
      continue;
    }
    const nextXByInstance = computeNextSubLaneClipXMap(row.clips, toX, w);
    for (const clip of row.clips) {
      const nextClipX = nextXByInstance.get(clip.instance.instanceId) ?? w;
      drawEventClipCard(ctx, clip, -props.scrollTopPx, toX, w, props, queryNorm, nextClipX);
    }
  }

  // 1e. Ghost Draft Preview on Timed Track (Click & Drag to Create Event)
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
  ctx.fillStyle = "#131a24";
  ctx.fillRect(0, geometry.allDayTopY, w, geometry.allDayHeightPx);

  for (let d = firstDay; d <= lastDay; d += 1) {
    const dayStartMin = d * MINUTES_PER_DAY;
    const dx = Math.round(toX(dayStartMin)) + 0.5;
    if (dx >= 0 && dx <= w) {
      ctx.strokeStyle = weekdayMondayZero(d) === 0 ? "#37475e" : "#243040";
      ctx.beginPath();
      ctx.moveTo(dx, geometry.allDayTopY);
      ctx.lineTo(dx, pinnedBottomY);
      ctx.stroke();
    }
  }

  const allDayNextX = computeNextSubLaneClipXMap(geometry.allDayClips, toX, w);
  for (const clip of geometry.allDayClips) {
    const nextClipX = allDayNextX.get(clip.instance.instanceId) ?? w;
    drawEventClipCard(ctx, clip, 0, toX, w, props, queryNorm, nextClipX);
  }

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

  // Bottom border of sticky All-Day strip
  ctx.strokeStyle = "#2b384b";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, Math.round(pinnedBottomY) + 0.5);
  ctx.lineTo(w, Math.round(pinnedBottomY) + 0.5);
  ctx.stroke();

  // =========================================================================
  // LAYER 3: Sticky 2-Tier FCPX Timecode Ruler (y = 0 .. 48)
  // =========================================================================
  const tier1H = 25;
  ctx.fillStyle = "#151c27";
  ctx.fillRect(0, 0, w, tier1H);
  ctx.fillStyle = "#0f151e";
  ctx.fillRect(0, tier1H, w, geometry.rulerHeightPx - tier1H);

  let lastDayHeaderRightX = -100;
  let lastClockTickRightX = -100;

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
    const isToday = d === props.todayDayIndex;

    if (isToday && visibleW > 0) {
      ctx.fillStyle = "rgba(59, 130, 246, 0.22)";
      ctx.fillRect(visibleDx1, 0, visibleW, tier1H);
    } else if (wd >= 5 && visibleW > 0) {
      ctx.fillStyle = "rgba(30, 41, 59, 0.35)";
      ctx.fillRect(visibleDx1, 0, visibleW, tier1H);
    }

    // Day boundary tick in ruler
    if (rawDx1 >= 0 && rawDx1 <= w) {
      const rx = Math.round(rawDx1) + 0.5;
      ctx.strokeStyle = wd === 0 ? "#475973" : "#2b3748";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rx, 0);
      ctx.lineTo(rx, geometry.rulerHeightPx);
      ctx.stroke();
    }

    // Tier 1 Day Header Text (pinned smoothly to left edge when partially scrolled!)
    const headerX = visibleDx1 + 6;
    if (visibleW >= 28 && headerX >= lastDayHeaderRightX + 6) {
      const compact = dayPx < 92;
      const baseLabel = formatDayRulerLabelItalian(d, compact);
      const fullLabel = isToday && visibleW >= 135 ? `${baseLabel} • OGGI` : baseLabel;
      ctx.font = isToday
        ? "700 11px system-ui, -apple-system, sans-serif"
        : "600 11px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = isToday ? "#60a5fa" : wd >= 5 ? "#94a3b8" : "#e2e8f0";
      const drawnW = drawClippedText(ctx, fullLabel, headerX, 16, Math.max(18, visibleW - 10));
      lastDayHeaderRightX = headerX + drawnW;
    }

    // Tier 2 Clock Ticks & Labels
    if (clockSpec.minorMin < MINUTES_PER_DAY) {
      ctx.font = "10px ui-monospace, SFMono-Regular, Consolas, monospace";
      for (let off = 0; off < MINUTES_PER_DAY; off += clockSpec.minorMin) {
        const tMin = dayStartMin + off;
        if (tMin < winStart || tMin > winEnd) {
          continue;
        }
        const tx = Math.round(toX(tMin)) + 0.5;
        const isLabeled = off % clockSpec.labelMin === 0;
        ctx.strokeStyle = isLabeled ? "#384659" : "#232d3b";
        ctx.beginPath();
        ctx.moveTo(tx, isLabeled ? tier1H + 2 : tier1H + 13);
        ctx.lineTo(tx, geometry.rulerHeightPx);
        ctx.stroke();

        if (isLabeled) {
          const hr = Math.floor(off / 60);
          const mn = off % 60;
          const label = formatHHMM(hr, mn);
          const lx = tx + 4;
          if (lx >= lastClockTickRightX + 8 && lx + 34 <= w) {
            ctx.fillStyle = off === 0 ? "#94a3b8" : "#7c8aa0";
            ctx.fillText(label, lx, geometry.rulerHeightPx - 7);
            lastClockTickRightX = lx + 33;
          }
        }
      }
    }
  }

  // Ruler separator lines
  ctx.strokeStyle = "#232e3d";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, tier1H + 0.5);
  ctx.lineTo(w, tier1H + 0.5);
  ctx.moveTo(0, geometry.rulerHeightPx - 0.5);
  ctx.lineTo(w, geometry.rulerHeightPx - 0.5);
  ctx.stroke();

  // =========================================================================
  // LAYER 4: Global Overlays (Yellow Snap Guide, Live Now Playhead, FCPX Skimmer, Live HUD)
  // =========================================================================
  if (
    props.activeSnapEdgeMin !== null &&
    props.activeSnapEdgeMin >= winStart &&
    props.activeSnapEdgeMin <= winEnd
  ) {
    const sx = Math.round(toX(props.activeSnapEdgeMin)) + 0.5;
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx, tier1H);
    ctx.lineTo(sx, h);
    ctx.stroke();
  }

  // Live "Adesso" (Now) Coral-Red Playhead
  if (props.nowEpochMin >= winStart && props.nowEpochMin <= winEnd) {
    const nx = Math.round(toX(props.nowEpochMin)) + 0.5;
    ctx.strokeStyle = "#f43f5e";
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(nx, tier1H);
    ctx.lineTo(nx, h);
    ctx.stroke();

    ctx.fillStyle = "#f43f5e";
    ctx.beginPath();
    ctx.moveTo(nx - 5, tier1H);
    ctx.lineTo(nx + 5, tier1H);
    ctx.lineTo(nx, tier1H + 7);
    ctx.closePath();
    ctx.fill();
  }

  // FCPX Hover Skimmer + Floating Timecode Pill
  if (props.skimmerMin !== null && props.skimmerMin >= winStart && props.skimmerMin <= winEnd) {
    const skX = Math.round(toX(props.skimmerMin)) + 0.5;
    ctx.strokeStyle =
      props.activeTool === "BLADE" ? "rgba(239, 68, 68, 0.75)" : "rgba(226, 232, 240, 0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(skX, tier1H);
    ctx.lineTo(skX, h);
    ctx.stroke();

    const badgeText =
      props.liveHUDLabel ??
      (props.activeTool === "BLADE"
        ? `✂ ${formatSkimmerBadgeItalian(props.skimmerMin)}`
        : formatSkimmerBadgeItalian(props.skimmerMin));
    ctx.font = "600 10.5px ui-monospace, SFMono-Regular, Consolas, monospace";
    const textW = ctx.measureText(badgeText).width;
    const pillW = textW + 14;
    const pillX = Math.max(4, Math.min(w - pillW - 4, skX - pillW / 2));
    const pillY = tier1H + 3;

    ctx.fillStyle = props.activeTool === "BLADE" ? "#7f1d1d" : "#1e293b";
    ctx.strokeStyle = props.activeTool === "BLADE" ? "#ef4444" : "#475569";
    ctx.lineWidth = 1;
    fillRoundedRect(ctx, pillX, pillY, pillW, 18, 4);
    strokeRoundedRect(ctx, pillX, pillY, pillW, 18, 4);

    ctx.fillStyle = "#f8fafc";
    ctx.fillText(badgeText, pillX + 7, pillY + 12.5);
  }

  ctx.restore();
}

function computeNextSubLaneClipXMap(
  clips: readonly PositionedClip[],
  toX: (m: number) => number,
  canvasWidth: number,
): Map<string, number> {
  const byLane = new Map<number, PositionedClip[]>();
  for (const c of clips) {
    const arr = byLane.get(c.subLane) ?? [];
    arr.push(c);
    byLane.set(c.subLane, arr);
  }
  const result = new Map<string, number>();
  for (const laneClips of byLane.values()) {
    laneClips.sort((a, b) => a.instance.startMin - b.instance.startMin);
    for (let i = 0; i < laneClips.length; i += 1) {
      const cur = laneClips[i];
      if (cur === undefined) {
        continue;
      }
      const next = laneClips[i + 1];
      const limitX =
        next !== undefined ? Math.min(canvasWidth, toX(next.instance.startMin)) : canvasWidth;
      result.set(cur.instance.instanceId, limitX);
    }
  }
  return result;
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
): void {
  const { instance } = clip;
  const rawX1 = toX(instance.startMin);
  const rawX2 = toX(instance.endMin);
  if (rawX2 < -2 || rawX1 > canvasWidth + 2) {
    return;
  }

  const x1 = Math.max(-2, rawX1);
  const x2 = Math.min(canvasWidth + 2, Math.max(rawX1 + 6, rawX2));
  const width = Math.max(5, x2 - x1 - 1.5);
  const y = clip.topY + yOffset;
  const height = clip.heightPx;

  const isSelected = props.selectedEventId === instance.masterEventId;
  const isHovered = props.hoveredInstanceId === instance.instanceId;
  const matchesSearch =
    queryNorm.length === 0 ||
    instance.title.toLowerCase().includes(queryNorm) ||
    instance.location.toLowerCase().includes(queryNorm) ||
    instance.description.toLowerCase().includes(queryNorm);

  ctx.save();
  if (!matchesSearch) {
    ctx.globalAlpha = 0.22;
  }

  // FCPX Clip Body (translucent saturated track fill over dark backing)
  ctx.fillStyle = "#121822";
  fillRoundedRect(ctx, x1 + 0.75, y, width, height, 6);

  ctx.fillStyle = hexToRgba(clip.trackColor, isSelected ? 0.36 : isHovered ? 0.3 : 0.23);
  fillRoundedRect(ctx, x1 + 0.75, y, width, height, 6);

  // Top / Left FCPX Color Accent Bar
  ctx.save();
  clipRoundedRect(ctx, x1 + 0.75, y, width, height, 6);
  ctx.fillStyle = clip.trackColor;
  ctx.fillRect(x1 + 0.75, y, 4.5, height);
  if (!instance.isAllDay) {
    ctx.fillStyle = hexToRgba(clip.trackColor, 0.45);
    ctx.fillRect(x1 + 0.75, y, width, 3);
  }

  // FCPX '[' and ']' Edge Trim Handles when hovered or selected in SELECT mode
  if (
    props.activeTool === "SELECT" &&
    !instance.sourceReadonly &&
    (isSelected || isHovered) &&
    width >= 28
  ) {
    ctx.fillStyle = hexToRgba(clip.trackColor, 0.85);
    ctx.fillRect(x1 + 0.75, y, 6, height);
    ctx.fillRect(x1 + 0.75 + width - 6, y, 6, height);

    ctx.fillStyle = "#f8fafc";
    const midY = y + height / 2;
    ctx.fillRect(x1 + 3, midY - 5, 1.5, 10);
    ctx.fillRect(x1 + width - 3.5, midY - 5, 1.5, 10);
  }

  // Typography (strictly 1:1 glyph ratio via binary-searched ellipsis clipping)
  const textPadLeft = 9;
  const maxTextW = width - textPadLeft - 6;
  if (maxTextW >= 12) {
    const titlePrefix = instance.recurrence !== "NONE" ? "↻ " : "";
    if (instance.isAllDay || height <= 28) {
      ctx.font = "600 11.5px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = "#f8fafc";
      const allDayLabel =
        instance.location.length > 0 && maxTextW > 140
          ? `${titlePrefix}${instance.title}  •  ${instance.location}`
          : `${titlePrefix}${instance.title}`;
      drawClippedText(ctx, allDayLabel, x1 + textPadLeft, y + 15, maxTextW);
    } else {
      ctx.font = "600 12px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = "#f8fafc";
      drawClippedText(ctx, `${titlePrefix}${instance.title}`, x1 + textPadLeft, y + 18, maxTextW);

      if (maxTextW >= 36) {
        const timeStr = formatEventTimeRangeItalian(instance.startMin, instance.endMin, false);
        let metaLine = timeStr;
        if (instance.location.length > 0 && maxTextW >= 115) {
          metaLine += `  •  ${instance.location}`;
        }
        if (instance.attendees.length > 0 && maxTextW >= 180) {
          metaLine += `  •  ${instance.attendees.length} inv.`;
        }
        ctx.font = "500 10.5px system-ui, -apple-system, sans-serif";
        ctx.fillStyle = "#cbd5e1";
        drawClippedText(ctx, metaLine, x1 + textPadLeft, y + 35, maxTextW);
      }
    }
  }

  // Blade Split Dashed Red Cut Line on targeted clip
  if (
    props.bladePreview !== null &&
    props.bladePreview.instanceId === instance.instanceId &&
    props.bladePreview.cutMin > instance.startMin &&
    props.bladePreview.cutMin < instance.endMin
  ) {
    const cutX = Math.round(toX(props.bladePreview.cutMin)) + 0.5;
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(cutX, y);
    ctx.lineTo(cutX, y + height);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();

  // Clip Border (bright FCPX selection ring when selected or search-matched)
  if (isSelected) {
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 2;
  } else if (queryNorm.length > 0 && matchesSearch) {
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 1.75;
  } else {
    ctx.strokeStyle = hexToRgba(clip.trackColor, isHovered ? 0.95 : 0.62);
    ctx.lineWidth = 1;
  }
  strokeRoundedRect(ctx, x1 + 0.75, y, width, height, 6);

  // Adjacent non-colliding callout title+time when zoomed out (clip pill narrower than 54px)
  if (!instance.isAllDay && width < 54) {
    const labelStartX = x1 + 0.75 + width + 5;
    const availableSideW = Math.min(170, nextSameLaneClipX - labelStartX - 6);
    if (availableSideW >= 28) {
      const titlePrefix = instance.recurrence !== "NONE" ? "↻ " : "";
      ctx.font = isSelected
        ? "700 11px system-ui, -apple-system, sans-serif"
        : "600 11px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = isSelected ? "#ffffff" : "#e2e8f0";
      drawClippedText(ctx, `${titlePrefix}${instance.title}`, labelStartX, y + 20, availableSideW);

      const startDtHr = Math.floor(
        (((instance.startMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY) / 60,
      );
      const startDtMn = ((instance.startMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % 60;
      const shortClock = formatHHMM(startDtHr, startDtMn);
      ctx.font = "500 10px ui-monospace, SFMono-Regular, Consolas, monospace";
      ctx.fillStyle = "#94a3b8";
      drawClippedText(ctx, shortClock, labelStartX, y + 35, availableSideW);
    }
  }

  ctx.restore();
}

function drawDraftClipOverlay(
  ctx: CanvasRenderingContext2D,
  draft: DraftEventPreview,
  y: number,
  height: number,
  toX: (m: number) => number,
  canvasWidth: number,
): void {
  const x1 = Math.max(0, toX(draft.startMin));
  const x2 = Math.min(canvasWidth, Math.max(x1 + 8, toX(draft.endMin)));
  const width = Math.max(6, x2 - x1);

  ctx.save();
  ctx.fillStyle = hexToRgba(draft.color, 0.28);
  fillRoundedRect(ctx, x1, y, width, height, 6);

  ctx.strokeStyle = draft.color;
  ctx.lineWidth = 1.75;
  ctx.setLineDash([5, 3]);
  strokeRoundedRect(ctx, x1, y, width, height, 6);
  ctx.setLineDash([]);

  const durLabel = formatDurationBadgeItalian(draft.endMin - draft.startMin);
  const rangeLabel = `${formatEventTimeRangeItalian(draft.startMin, draft.endMin, draft.isAllDay)} (${durLabel})`;
  if (width >= 48) {
    ctx.font = "600 11px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = "#f8fafc";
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

function drawClippedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
): number {
  if (maxWidth <= 4 || text.length === 0) {
    return 0;
  }
  const fullW = ctx.measureText(text).width;
  if (fullW <= maxWidth) {
    ctx.fillText(text, x, y);
    return fullW;
  }
  const ellipsis = "…";
  const ellW = ctx.measureText(ellipsis).width;
  if (ellW > maxWidth) {
    return 0;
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
  const clipped = lo > 0 ? `${text.slice(0, lo).trimEnd()}${ellipsis}` : ellipsis;
  ctx.fillText(clipped, x, y);
  return ctx.measureText(clipped).width;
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

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) {
    return `rgba(59, 130, 246, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
