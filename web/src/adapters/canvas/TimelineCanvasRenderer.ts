import {
  formatTimecodeMin,
  type MobileZoomPreset,
  resolveVisibleTimeWindow,
  type SessionAnchor,
  type StorylineTask,
  type ViewLayout,
} from "../../domain/sessionFsm";
import type { ScheduledSlice } from "../../domain/solver";
import {
  DEFAULT_DAILY_IN_MIN,
  DEFAULT_DAILY_OUT_MIN,
  formatClockOnlyMin,
  formatDayHeaderItalian,
  MINUTES_PER_DAY,
  realMinuteToVisual,
  visualToRealMinute,
} from "../../domain/weekProjection";

export const DESKTOP_CANVAS_CSS_HEIGHT = 282;
export const MOBILE_CANVAS_CSS_HEIGHT = 520;
export const MINIMAP_HIT_BOTTOM_Y = 46;

const HORIZONTAL_PAD_X = 20;
const VERTICAL_PAD_TOP = 38;
const VERTICAL_PAD_BOTTOM = 20;

export interface CanvasTimelineRenderProps {
  readonly dayDate?: string;
  readonly horizonDays?: number;
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly viewportStartMin?: number;
  readonly viewportSpanMin?: number;
  readonly compressNightHours?: boolean;
  readonly anchors: readonly SessionAnchor[];
  readonly scheduledSlices: readonly ScheduledSlice[];
  readonly ghostSlices?: readonly ScheduledSlice[];
  readonly tasksById: ReadonlyMap<string, StorylineTask>;
  readonly viewLayout?: ViewLayout;
  readonly mobileZoom?: MobileZoomPreset;
}

export interface CanvasCoordConversionParams {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly viewLayout: ViewLayout;
  readonly mobileZoom: MobileZoomPreset;
  readonly horizonDays?: number;
  readonly viewportStartMin?: number;
  readonly viewportSpanMin?: number;
  readonly compressNightHours?: boolean;
  readonly snapStepMin?: number;
}

export function isDesktopMinimapHit(
  offsetY: number,
  viewLayout: ViewLayout,
  horizonDays: number,
): boolean {
  return (
    viewLayout === "DESKTOP_HORIZONTAL" &&
    horizonDays > 1 &&
    offsetY >= 0 &&
    offsetY <= MINIMAP_HIT_BOTTOM_Y
  );
}

export function minimapCoordToViewportStart(params: {
  readonly offsetX: number;
  readonly cssWidth: number;
  readonly horizonDays: number;
  readonly viewportSpanMin: number;
  readonly compressNightHours: boolean;
}): number {
  const totalMin = Math.max(MINUTES_PER_DAY, params.horizonDays * MINUTES_PER_DAY);
  const usableW = Math.max(1, params.cssWidth - HORIZONTAL_PAD_X * 2);
  const ratio = Math.max(0, Math.min(1, (params.offsetX - HORIZONTAL_PAD_X) / usableW));
  const visStart = realMinuteToVisual(0, params.compressNightHours);
  const visEnd = realMinuteToVisual(totalMin, params.compressNightHours);
  const targetVis = visStart + ratio * (visEnd - visStart);
  const centerMin = visualToRealMinute(targetVis, params.compressNightHours);
  const rawStart = Math.round(centerMin - params.viewportSpanMin / 2);
  return Math.max(0, Math.min(totalMin - params.viewportSpanMin, rawStart));
}

export function canvasCoordToMinute(params: CanvasCoordConversionParams): number {
  const horizonDays = params.horizonDays ?? 1;
  const compress = params.compressNightHours ?? false;

  const windowArgs = {
    dayInPointMin: params.dayInPointMin,
    dayOutPointMin: params.dayOutPointMin,
    playheadMin: params.playheadMin,
    viewLayout: params.viewLayout,
    mobileZoom: params.mobileZoom,
    horizonDays,
    ...(params.viewportStartMin !== undefined ? { viewportStartMin: params.viewportStartMin } : {}),
    ...(params.viewportSpanMin !== undefined ? { viewportSpanMin: params.viewportSpanMin } : {}),
  };
  const { windowStartMin, windowEndMin } = resolveVisibleTimeWindow(windowArgs);

  let ratio = 0;
  if (params.viewLayout === "DESKTOP_HORIZONTAL") {
    const usableW = Math.max(1, params.cssWidth - HORIZONTAL_PAD_X * 2);
    ratio = Math.max(0, Math.min(1, (params.offsetX - HORIZONTAL_PAD_X) / usableW));
  } else {
    const usableH = Math.max(1, params.cssHeight - VERTICAL_PAD_TOP - VERTICAL_PAD_BOTTOM);
    ratio = Math.max(0, Math.min(1, (params.offsetY - VERTICAL_PAD_TOP) / usableH));
  }

  const visStart = realMinuteToVisual(windowStartMin, compress);
  const visEnd = realMinuteToVisual(windowEndMin, compress);
  const rawVis = visStart + ratio * Math.max(0.001, visEnd - visStart);
  const rawMin = visualToRealMinute(rawVis, compress);

  const step = Math.max(1, Math.trunc(params.snapStepMin ?? 5));
  const snapped = Math.round(rawMin / step) * step;

  return Math.max(params.dayInPointMin, Math.min(params.dayOutPointMin, Math.trunc(snapped)));
}

export function renderProportionalTimelineCanvas(
  canvas: HTMLCanvasElement,
  props: CanvasTimelineRenderProps,
): void {
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return;
  }

  const viewLayout: ViewLayout = props.viewLayout ?? "DESKTOP_HORIZONTAL";
  const mobileZoom: MobileZoomPreset = props.mobileZoom ?? "WORKDAY_8H";
  const ghostSlices = props.ghostSlices ?? [];
  const horizonDays = props.horizonDays ?? 1;

  const dpr = window.devicePixelRatio || 1;
  const cssWidth = Math.max(
    280,
    canvas.clientWidth || (viewLayout === "MOBILE_VERTICAL" ? 380 : 960),
  );
  const cssHeight =
    viewLayout === "MOBILE_VERTICAL" ? MOBILE_CANVAS_CSS_HEIGHT : DESKTOP_CANVAS_CSS_HEIGHT;

  const targetPixelW = Math.round(cssWidth * dpr);
  const targetPixelH = Math.round(cssHeight * dpr);
  if (canvas.width !== targetPixelW || canvas.height !== targetPixelH) {
    canvas.width = targetPixelW;
    canvas.height = targetPixelH;
  }

  ctx.save();
  ctx.scale(dpr, dpr);

  if (viewLayout === "MOBILE_VERTICAL") {
    renderMobileVerticalStrip(
      ctx,
      cssWidth,
      cssHeight,
      props,
      mobileZoom,
      horizonDays,
      ghostSlices,
    );
  } else {
    renderDesktopHorizontalStrip(ctx, cssWidth, cssHeight, props, horizonDays, ghostSlices);
  }

  ctx.restore();
}

function renderDesktopHorizontalStrip(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  props: CanvasTimelineRenderProps,
  horizonDays: number,
  ghostSlices: readonly ScheduledSlice[],
): void {
  ctx.fillStyle = "#11161d";
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const padLeft = HORIZONTAL_PAD_X;
  const padRight = HORIZONTAL_PAD_X;
  const usableW = Math.max(1, cssWidth - padLeft - padRight);
  const isMultiDay = horizonDays > 1;
  const compress = isMultiDay && (props.compressNightHours ?? true);
  const baseDate = props.dayDate ?? "2026-03-16";

  const windowArgs = {
    dayInPointMin: props.dayInPointMin,
    dayOutPointMin: props.dayOutPointMin,
    playheadMin: props.playheadMin,
    viewLayout: "DESKTOP_HORIZONTAL" as const,
    mobileZoom: props.mobileZoom ?? "WORKDAY_8H",
    horizonDays,
    ...(props.viewportStartMin !== undefined ? { viewportStartMin: props.viewportStartMin } : {}),
    ...(props.viewportSpanMin !== undefined ? { viewportSpanMin: props.viewportSpanMin } : {}),
  };
  const { windowStartMin, windowEndMin } = resolveVisibleTimeWindow(windowArgs);
  const windowSpanMin = Math.max(1, windowEndMin - windowStartMin);

  const visWinStart = realMinuteToVisual(windowStartMin, compress);
  const visWinEnd = realMinuteToVisual(windowEndMin, compress);
  const visWinSpan = Math.max(0.001, visWinEnd - visWinStart);

  const minToX = (m: number): number => {
    const clamped = Math.max(windowStartMin, Math.min(windowEndMin, m));
    const vis = realMinuteToVisual(clamped, compress);
    return padLeft + ((vis - visWinStart) / visWinSpan) * usableW;
  };

  // Vertical layout coordinates depending on whether FCPX Week Navigator Minimap is active
  const rulerTopY = isMultiDay ? 50 : 8;
  const refY = isMultiDay ? 72 : 26;
  const refH = 22;
  const anchorY = isMultiDay ? 102 : 56;
  const anchorH = 54;
  const storyY = isMultiDay ? 166 : 124;
  const storyH = isMultiDay ? 86 : 84;
  const bottomY = cssHeight - 10;

  // 0. FCPX Week Overview Minimap / Navigator Bar (always spans entire 7-day week 0..10080)
  if (isMultiDay) {
    renderWeekMinimapNavigator(
      ctx,
      padLeft,
      6,
      usableW,
      36,
      horizonDays,
      baseDate,
      compress,
      windowStartMin,
      windowEndMin,
      props.playheadMin,
      props.anchors,
      props.scheduledSlices,
    );
  }

  // 1. Track Backgrounds + Continuous Night/Off-Hours Shading + Day Headers
  ctx.fillStyle = "#161d26";
  ctx.fillRect(padLeft, anchorY, usableW, anchorH);
  ctx.fillRect(padLeft, storyY, usableW, storyH);

  if (isMultiDay) {
    for (let d = 0; d < horizonDays; d += 1) {
      const dayStart = d * MINUTES_PER_DAY;
      const dayActiveIn = dayStart + DEFAULT_DAILY_IN_MIN;
      const dayActiveOut = dayStart + DEFAULT_DAILY_OUT_MIN;
      const dayEnd = (d + 1) * MINUTES_PER_DAY;

      // Subtle weekend tint on Saturday (5) & Sunday (6)
      if (d % 7 >= 5 && dayEnd > windowStartMin && dayStart < windowEndMin) {
        const wx1 = minToX(dayStart);
        const wx2 = minToX(dayEnd);
        ctx.fillStyle = "rgba(30, 41, 59, 0.22)";
        ctx.fillRect(wx1, anchorY, wx2 - wx1, storyY + storyH - anchorY);
      }

      // Off-hours night bands [00:00..09:00) and [19:00..24:00)
      drawNightBandHorizontal(
        ctx,
        minToX,
        dayStart,
        dayActiveIn,
        windowStartMin,
        windowEndMin,
        anchorY,
        storyY + storyH,
      );
      drawNightBandHorizontal(
        ctx,
        minToX,
        dayActiveOut,
        dayEnd,
        windowStartMin,
        windowEndMin,
        anchorY,
        storyY + storyH,
      );

      // Day boundary vertical divider & Italian day header pill (LUN 16/03 .. DOM 22/03)
      if (dayEnd > windowStartMin && dayStart < windowEndMin) {
        const dx1 = minToX(dayStart);
        const dx2 = minToX(dayEnd);
        ctx.strokeStyle = "#38485c";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(Math.round(dx1) + 0.5, rulerTopY);
        ctx.lineTo(Math.round(dx1) + 0.5, bottomY);
        ctx.stroke();
        ctx.lineWidth = 1;

        const dayWidth = dx2 - dx1;
        if (dayWidth >= 42) {
          const dayHeader = formatDayHeaderItalian(baseDate, d);
          ctx.fillStyle = d % 7 >= 5 ? "#9fb1c6" : "#e6edf3";
          ctx.font = "700 11px system-ui, -apple-system, sans-serif";
          drawClippedText(ctx, dayHeader, dx1 + 5, rulerTopY + 13, dayWidth - 10);
        }
      }
    }
  }

  // 2. Adaptive Timecode Ruler Ticks
  ctx.font = "10px ui-monospace, SFMono-Regular, Consolas, monospace";
  ctx.lineWidth = 1;

  if (!isMultiDay) {
    const firstHalfHour = Math.ceil(windowStartMin / 30) * 30;
    for (let t = firstHalfHour; t <= windowEndMin; t += 30) {
      const x = Math.round(minToX(t)) + 0.5;
      const isHour = t % 60 === 0;
      ctx.strokeStyle = isHour ? "#263040" : "#1c2430";
      ctx.beginPath();
      ctx.moveTo(x, isHour ? 24 : 52);
      ctx.lineTo(x, bottomY);
      ctx.stroke();
      if (isHour) {
        ctx.fillStyle = "#8b949e";
        ctx.fillText(formatClockOnlyMin(t), x - 16, 16);
      }
    }
  } else {
    // Adaptive clock markers inside each visible day with mechanical anti-overlap guard
    // against Day Headers ("LUN 16/03" .. "DOM 22/03") and compressed night ticks.
    const DAY_HEADER_RESERVED_PX = 76;
    const CLOCK_LABEL_WIDTH_PX = 33;
    const MIN_LABEL_GAP_PX = 6;

    const clockStep =
      windowSpanMin > 4320 ? 300 : windowSpanMin > 1800 ? 180 : windowSpanMin > 720 ? 60 : 30;
    for (let d = 0; d < horizonDays; d += 1) {
      const dayBase = d * MINUTES_PER_DAY;
      if (dayBase + MINUTES_PER_DAY <= windowStartMin || dayBase >= windowEndMin) {
        continue;
      }
      const dayStartX = minToX(dayBase);
      const dayEndX = minToX(dayBase + MINUTES_PER_DAY);
      const dayPx = dayEndX - dayStartX;
      let lastLabelRightX = dayPx >= 42 ? dayStartX + DAY_HEADER_RESERVED_PX : dayStartX;

      const ticks =
        clockStep === 300
          ? [540, 840, 1140] // 09:00, 14:00, 19:00 in full 7-day overview
          : clockStep === 180
            ? [540, 720, 900, 1080] // 09:00, 12:00, 15:00, 18:00 in 3-day view
            : null;

      if (ticks !== null) {
        for (const offset of ticks) {
          const t = dayBase + offset;
          if (t < windowStartMin || t > windowEndMin) {
            continue;
          }
          const x = Math.round(minToX(t)) + 0.5;
          ctx.strokeStyle = "#222c3a";
          ctx.beginPath();
          ctx.moveTo(x, refY);
          ctx.lineTo(x, bottomY);
          ctx.stroke();

          const labelX = x + 3;
          if (
            dayPx >= 115 &&
            labelX >= lastLabelRightX + MIN_LABEL_GAP_PX &&
            labelX + CLOCK_LABEL_WIDTH_PX <= dayEndX - 3
          ) {
            ctx.fillStyle = "#7d8590";
            ctx.fillText(formatClockOnlyMin(offset), labelX, rulerTopY + 13);
            lastLabelRightX = labelX + CLOCK_LABEL_WIDTH_PX;
          }
        }
      } else {
        for (let offset = 0; offset < MINUTES_PER_DAY; offset += clockStep) {
          const t = dayBase + offset;
          if (t < windowStartMin || t > windowEndMin) {
            continue;
          }
          const x = Math.round(minToX(t)) + 0.5;
          const isHour = offset % 60 === 0;
          ctx.strokeStyle = isHour ? "#243040" : "#1b232e";
          ctx.beginPath();
          ctx.moveTo(x, refY);
          ctx.lineTo(x, bottomY);
          ctx.stroke();
          if (isHour && offset > 0) {
            const labelX = x + 3;
            if (
              labelX >= lastLabelRightX + MIN_LABEL_GAP_PX &&
              labelX + CLOCK_LABEL_WIDTH_PX <= dayEndX - 3
            ) {
              ctx.fillStyle = "#8b949e";
              ctx.fillText(formatClockOnlyMin(offset), labelX, rulerTopY + 13);
              lastLabelRightX = labelX + CLOCK_LABEL_WIDTH_PX;
            }
          }
        }
      }
    }
  }

  // 3. Reference Header Strip (Per-day spanned banners in multi-day week; full bar in single-day)
  ctx.fillStyle = "#151d27";
  ctx.strokeStyle = "#253343";
  ctx.fillRect(padLeft, refY, usableW, refH);
  ctx.strokeRect(padLeft, refY, usableW, refH);

  const refAnchors = props.anchors.filter(
    (anc) => anc.isAllDay || anc.isTransparent || anc.class === "REFERENCE_HEADER",
  );
  if (!isMultiDay) {
    const referenceLabels = refAnchors.map((a) =>
      a.title !== undefined && a.title.length > 0 ? a.title : a.id,
    );
    ctx.fillStyle = "#9fb1c6";
    ctx.font = "11px system-ui, -apple-system, sans-serif";
    const refSummary =
      referenceLabels.length > 0
        ? `INTESTAZIONE RIF.: ${referenceLabels.join("  •  ")}`
        : "INTESTAZIONE RIF.: Nessun evento giornaliero o trasparente";
    drawClippedText(ctx, refSummary, padLeft + 8, refY + 15, Math.max(40, usableW - 16));
  } else if (refAnchors.length === 0) {
    ctx.fillStyle = "#6e7681";
    ctx.font = "11px system-ui, -apple-system, sans-serif";
    drawClippedText(
      ctx,
      "INTESTAZIONE RIF.: Nessun evento giornaliero sulla settimana",
      padLeft + 8,
      refY + 15,
      Math.max(40, usableW - 16),
    );
  } else {
    for (const refAnc of refAnchors) {
      if (refAnc.endMin <= windowStartMin || refAnc.startMin >= windowEndMin) {
        continue;
      }
      const rx1 = minToX(refAnc.startMin);
      const rx2 = minToX(refAnc.endMin);
      const rw = Math.max(4, rx2 - rx1 - 2);
      ctx.fillStyle = "#1d2a3a";
      ctx.strokeStyle = "#3b5370";
      ctx.fillRect(rx1 + 1, refY + 2, rw, refH - 4);
      ctx.strokeRect(rx1 + 1, refY + 2, rw, refH - 4);
      if (rw >= 24) {
        ctx.fillStyle = "#bdd1e8";
        ctx.font = "600 10px system-ui, -apple-system, sans-serif";
        drawClippedText(ctx, refAnc.title ?? refAnc.id, rx1 + 5, refY + 14, rw - 8);
      }
    }
  }

  // 4. Track Lane 1: Fixed Timecode Anchors + J/L Pre/Post Transition Buffers
  for (const anc of props.anchors) {
    if (anc.isAllDay || anc.isTransparent || anc.class === "REFERENCE_HEADER") {
      continue;
    }
    const effStart = anc.startMin - anc.preBufferMin;
    const effEnd = anc.endMin + anc.postBufferMin;
    if (effEnd <= windowStartMin || effStart >= windowEndMin) {
      continue;
    }

    const bufStartX = minToX(effStart);
    const coreStartX = minToX(anc.startMin);
    const coreEndX = minToX(anc.endMin);
    const bufEndX = minToX(effEnd);

    if (coreStartX > bufStartX + 0.5) {
      const bw = coreStartX - bufStartX;
      ctx.fillStyle = "rgba(210, 153, 34, 0.24)";
      ctx.strokeStyle = "rgba(210, 153, 34, 0.62)";
      ctx.fillRect(bufStartX, anchorY + 4, bw, anchorH - 8);
      ctx.strokeRect(bufStartX, anchorY + 4, bw, anchorH - 8);
      if (bw >= 12) {
        ctx.fillStyle = "#e3b341";
        ctx.font = "600 10px ui-monospace, monospace";
        ctx.fillText("J", bufStartX + 2, anchorY + 16);
      }
    }

    if (bufEndX > coreEndX + 0.5) {
      const bw = bufEndX - coreEndX;
      ctx.fillStyle = "rgba(210, 153, 34, 0.24)";
      ctx.strokeStyle = "rgba(210, 153, 34, 0.62)";
      ctx.fillRect(coreEndX, anchorY + 4, bw, anchorH - 8);
      ctx.strokeRect(coreEndX, anchorY + 4, bw, anchorH - 8);
      if (bw >= 12) {
        ctx.fillStyle = "#e3b341";
        ctx.font = "600 10px ui-monospace, monospace";
        ctx.fillText("L", bufEndX - 9, anchorY + 16);
      }
    }

    const coreW = Math.max(3, coreEndX - coreStartX);
    ctx.fillStyle = "#2d3b4e";
    ctx.strokeStyle = anc.class === "HARD_LOCKED_ANCHOR" ? "#7998bd" : "#58789e";
    ctx.lineWidth = 1.25;
    ctx.fillRect(coreStartX, anchorY + 4, coreW, anchorH - 8);
    ctx.strokeRect(coreStartX, anchorY + 4, coreW, anchorH - 8);
    ctx.lineWidth = 1;

    if (coreW >= 22) {
      const label =
        anc.title !== undefined && anc.title.length > 0 ? anc.title : `Ancora ${anc.id}`;
      ctx.fillStyle = "#e6edf3";
      ctx.font = "600 11px system-ui, sans-serif";
      drawClippedText(ctx, label, coreStartX + 4, anchorY + 23, Math.max(12, coreW - 8));
      if (coreW >= 38) {
        ctx.fillStyle = "#b1bac4";
        ctx.font = "10px ui-monospace, monospace";
        drawClippedText(
          ctx,
          `${formatClockOnlyMin(anc.startMin)}-${formatClockOnlyMin(anc.endMin)}`,
          coreStartX + 4,
          anchorY + 39,
          Math.max(12, coreW - 8),
        );
      }
    }
  }

  // 5. Track Lane 2: Single 1D Primary Magnetic Storyline (including cross-day Auto-Split bridges!)
  const sliceTotalsByClip = countSlicesPerClip(props.scheduledSlices);
  const slicesByClip = groupSlicesByClip(props.scheduledSlices);

  for (const [, clipSlices] of slicesByClip) {
    if (clipSlices.length < 2) {
      continue;
    }
    for (let i = 0; i < clipSlices.length - 1; i += 1) {
      const leftSlice = clipSlices[i];
      const rightSlice = clipSlices[i + 1];
      if (leftSlice === undefined || rightSlice === undefined) {
        continue;
      }
      if (rightSlice.startMin <= windowStartMin || leftSlice.endMin >= windowEndMin) {
        continue;
      }
      const xFrom = minToX(leftSlice.endMin);
      const xTo = minToX(rightSlice.startMin);
      if (xTo <= xFrom + 1) {
        continue;
      }
      const bridgeY = storyY + 11;
      ctx.save();
      ctx.strokeStyle = "rgba(88, 166, 255, 0.82)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(xFrom, bridgeY);
      ctx.lineTo(xTo, bridgeY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#79c0ff";
      ctx.beginPath();
      ctx.arc(xFrom, bridgeY, 2.5, 0, Math.PI * 2);
      ctx.arc(xTo, bridgeY, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  for (const slice of props.scheduledSlices) {
    if (slice.endMin <= windowStartMin || slice.startMin >= windowEndMin) {
      continue;
    }
    const x1 = minToX(slice.startMin);
    const x2 = minToX(slice.endMin);
    const width = Math.max(3, x2 - x1 - 1.5);

    ctx.fillStyle = "#1f6feb";
    ctx.strokeStyle = "#58a6ff";
    ctx.lineWidth = 1;
    ctx.fillRect(x1 + 0.75, storyY + 18, width, storyH - 25);
    ctx.strokeRect(x1 + 0.75, storyY + 18, width, storyH - 25);

    if (width >= 20) {
      const task = props.tasksById.get(slice.clipId);
      const baseTitle = task !== undefined ? task.title : slice.clipId;
      const totalParts = sliceTotalsByClip.get(slice.clipId) ?? 1;
      const partSuffix = totalParts > 1 ? ` (${slice.sliceIndex + 1}/${totalParts})` : "";

      ctx.fillStyle = "#ffffff";
      ctx.font = "600 11px system-ui, sans-serif";
      drawClippedText(
        ctx,
        `${baseTitle}${partSuffix} [${slice.durationMin}m]`,
        x1 + 5,
        storyY + 41,
        Math.max(12, width - 9),
      );
      if (width >= 36) {
        ctx.fillStyle = "#c9d1d9";
        ctx.font = "10px ui-monospace, monospace";
        drawClippedText(
          ctx,
          `${formatClockOnlyMin(slice.startMin)}-${formatClockOnlyMin(slice.endMin)}`,
          x1 + 5,
          storyY + 58,
          Math.max(12, width - 9),
        );
      }
    }
  }

  // 6. Static Translucent Inline 1D Ghost Collision Preview
  if (ghostSlices.length > 0) {
    ctx.save();
    for (const ghost of ghostSlices) {
      if (ghost.endMin <= windowStartMin || ghost.startMin >= windowEndMin) {
        continue;
      }
      const gx1 = minToX(ghost.startMin);
      const gx2 = minToX(ghost.endMin);
      const gw = Math.max(4, gx2 - gx1 - 2);

      ctx.fillStyle = "rgba(121, 192, 255, 0.16)";
      ctx.fillRect(gx1 + 1, storyY + 15, gw, storyH - 20);

      ctx.strokeStyle = "rgba(165, 214, 255, 0.94)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(gx1 + 1, storyY + 15, gw, storyH - 20);
      ctx.setLineDash([]);

      if (gw > 44) {
        ctx.fillStyle = "#d2ebff";
        ctx.font = "600 10px ui-monospace, monospace";
        drawClippedText(
          ctx,
          `ALT ${formatTimecodeMin(ghost.startMin, horizonDays)}-${formatClockOnlyMin(ghost.endMin)}`,
          gx1 + 5,
          storyY + 28,
          Math.max(16, gw - 10),
        );
      }
    }
    ctx.restore();
  }

  // 7. Past-Dimming Playhead Overlay & Playhead Needle
  if (props.playheadMin > windowStartMin) {
    const dimEndX = minToX(Math.min(windowEndMin, props.playheadMin));
    if (dimEndX > padLeft) {
      ctx.fillStyle = "rgba(10, 13, 18, 0.54)";
      ctx.fillRect(padLeft, anchorY - 2, dimEndX - padLeft, bottomY - anchorY + 2);
    }
  }

  if (props.playheadMin >= windowStartMin && props.playheadMin <= windowEndMin) {
    const playheadX = minToX(props.playheadMin);
    ctx.strokeStyle = "#f0f6fc";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playheadX, refY + refH + 2);
    ctx.lineTo(playheadX, bottomY);
    ctx.stroke();

    ctx.fillStyle = "#f0f6fc";
    ctx.beginPath();
    ctx.moveTo(playheadX - 5, refY + refH + 2);
    ctx.lineTo(playheadX + 5, refY + refH + 2);
    ctx.lineTo(playheadX, refY + refH + 9);
    ctx.closePath();
    ctx.fill();
  }
}

function renderWeekMinimapNavigator(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  horizonDays: number,
  baseDate: string,
  compress: boolean,
  windowStartMin: number,
  windowEndMin: number,
  playheadMin: number,
  anchors: readonly SessionAnchor[],
  slices: readonly ScheduledSlice[],
): void {
  const totalMin = horizonDays * MINUTES_PER_DAY;
  const visTotalStart = realMinuteToVisual(0, compress);
  const visTotalSpan = Math.max(0.001, realMinuteToVisual(totalMin, compress) - visTotalStart);

  const mapMinToX = (m: number): number => {
    const clamped = Math.max(0, Math.min(totalMin, m));
    const vis = realMinuteToVisual(clamped, compress);
    return x + ((vis - visTotalStart) / visTotalSpan) * width;
  };

  ctx.fillStyle = "#0b0f14";
  ctx.strokeStyle = "#263040";
  ctx.lineWidth = 1;
  ctx.fillRect(x, y, width, height);
  ctx.strokeRect(x, y, width, height);

  // 7 Day cells inside Minimap
  for (let d = 0; d < horizonDays; d += 1) {
    const dx1 = mapMinToX(d * MINUTES_PER_DAY);
    const dx2 = mapMinToX((d + 1) * MINUTES_PER_DAY);
    if (d % 7 >= 5) {
      ctx.fillStyle = "rgba(30, 41, 59, 0.28)";
      ctx.fillRect(dx1, y + 1, dx2 - dx1, height - 2);
    }
    if (d > 0) {
      ctx.strokeStyle = "#212b38";
      ctx.beginPath();
      ctx.moveTo(Math.round(dx1) + 0.5, y);
      ctx.lineTo(Math.round(dx1) + 0.5, y + height);
      ctx.stroke();
    }
    ctx.fillStyle = "#8b949e";
    ctx.font = "600 9px system-ui, sans-serif";
    drawClippedText(ctx, formatDayHeaderItalian(baseDate, d), dx1 + 4, y + 11, dx2 - dx1 - 6);
  }

  // Miniature anchor bars
  ctx.fillStyle = "#6e88a8";
  for (const anc of anchors) {
    if (anc.isAllDay || anc.isTransparent || anc.class === "REFERENCE_HEADER") {
      continue;
    }
    const ax1 = mapMinToX(anc.startMin);
    const ax2 = mapMinToX(anc.endMin);
    ctx.fillRect(ax1, y + 15, Math.max(2, ax2 - ax1), 6);
  }

  // Miniature 1D storyline bars
  ctx.fillStyle = "#388bfd";
  for (const sl of slices) {
    const sx1 = mapMinToX(sl.startMin);
    const sx2 = mapMinToX(sl.endMin);
    ctx.fillRect(sx1, y + 24, Math.max(2, sx2 - sx1), 8);
  }

  // Dim outside active viewport lens
  const lensX1 = mapMinToX(windowStartMin);
  const lensX2 = mapMinToX(windowEndMin);
  ctx.fillStyle = "rgba(5, 8, 12, 0.52)";
  if (lensX1 > x) {
    ctx.fillRect(x, y, lensX1 - x, height);
  }
  if (lensX2 < x + width) {
    ctx.fillRect(lensX2, y, x + width - lensX2, height);
  }

  // FCPX Active Viewport Lens Bracket
  const lensW = Math.max(8, lensX2 - lensX1);
  ctx.strokeStyle = "#e3b341";
  ctx.lineWidth = 1.75;
  ctx.strokeRect(lensX1 + 0.5, y + 0.5, lensW - 1, height - 1);
  ctx.lineWidth = 1;

  // Minimap Playhead Needle
  const phX = mapMinToX(playheadMin);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(phX, y);
  ctx.lineTo(phX, y + height);
  ctx.stroke();
  ctx.lineWidth = 1;
}

function drawNightBandHorizontal(
  ctx: CanvasRenderingContext2D,
  minToX: (m: number) => number,
  bandStart: number,
  bandEnd: number,
  winStart: number,
  winEnd: number,
  topY: number,
  bottomY: number,
): void {
  const s = Math.max(winStart, bandStart);
  const e = Math.min(winEnd, bandEnd);
  if (e <= s) {
    return;
  }
  const x1 = minToX(s);
  const x2 = minToX(e);
  if (x2 <= x1 + 0.5) {
    return;
  }
  ctx.fillStyle = "rgba(8, 11, 16, 0.68)";
  ctx.fillRect(x1, topY, x2 - x1, bottomY - topY);
}

function renderMobileVerticalStrip(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  props: CanvasTimelineRenderProps,
  mobileZoom: MobileZoomPreset,
  horizonDays: number,
  ghostSlices: readonly ScheduledSlice[],
): void {
  ctx.fillStyle = "#11161d";
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const isMultiDay = horizonDays > 1;
  const compress = isMultiDay && (props.compressNightHours ?? true);
  const baseDate = props.dayDate ?? "2026-03-16";

  const { windowStartMin, windowEndMin } = resolveVisibleTimeWindow({
    dayInPointMin: props.dayInPointMin,
    dayOutPointMin: props.dayOutPointMin,
    playheadMin: props.playheadMin,
    viewLayout: "MOBILE_VERTICAL",
    mobileZoom,
    horizonDays,
  });

  const padTop = VERTICAL_PAD_TOP;
  const padBottom = VERTICAL_PAD_BOTTOM;
  const usableH = Math.max(1, cssHeight - padTop - padBottom);
  const visWinStart = realMinuteToVisual(windowStartMin, compress);
  const visWinSpan = Math.max(0.001, realMinuteToVisual(windowEndMin, compress) - visWinStart);

  const rulerW = 68;
  const laneX = rulerW + 6;
  const laneW = Math.max(120, cssWidth - laneX - 14);

  const minToY = (m: number): number => {
    const clamped = Math.max(windowStartMin, Math.min(windowEndMin, m));
    const vis = realMinuteToVisual(clamped, compress);
    return padTop + ((vis - visWinStart) / visWinSpan) * usableH;
  };

  const zoomLabel =
    mobileZoom === "FOCUS_2H"
      ? "Focus 2h"
      : mobileZoom === "WORKDAY_8H"
        ? "Giornata 8h"
        : mobileZoom === "CONTINUOUS_WEEK"
          ? "Settimana Continua 7g"
          : "Giornata Intera";
  const referenceLabels = collectReferenceHeaderLabels(props.anchors);
  ctx.fillStyle = "#151d27";
  ctx.fillRect(10, 8, cssWidth - 20, 22);
  ctx.strokeStyle = "#253343";
  ctx.strokeRect(10, 8, cssWidth - 20, 22);

  ctx.fillStyle = "#9fb1c6";
  ctx.font = "11px system-ui, sans-serif";
  const winStartLabel = formatTimecodeMin(windowStartMin, horizonDays);
  const winEndLabel = formatTimecodeMin(windowEndMin, horizonDays);
  const headerText =
    referenceLabels.length > 0
      ? `${zoomLabel} (${winStartLabel}-${winEndLabel}) • RIF.: ${referenceLabels.join(", ")}`
      : `${zoomLabel} (${winStartLabel}-${winEndLabel}) • Timeline Verticale Continua`;
  drawClippedText(ctx, headerText, 16, 23, Math.max(60, cssWidth - 32));

  ctx.fillStyle = "#161d26";
  ctx.fillRect(laneX, padTop, laneW, usableH);

  // Day dividers & night bands in vertical continuous mode
  if (isMultiDay) {
    for (let d = 0; d < horizonDays; d += 1) {
      const dStart = d * MINUTES_PER_DAY;
      const dEnd = (d + 1) * MINUTES_PER_DAY;
      if (dEnd <= windowStartMin || dStart >= windowEndMin) {
        continue;
      }
      const n1s = Math.max(windowStartMin, dStart);
      const n1e = Math.min(windowEndMin, dStart + DEFAULT_DAILY_IN_MIN);
      if (n1e > n1s) {
        ctx.fillStyle = "rgba(8, 11, 16, 0.68)";
        ctx.fillRect(laneX, minToY(n1s), laneW, minToY(n1e) - minToY(n1s));
      }
      const n2s = Math.max(windowStartMin, dStart + DEFAULT_DAILY_OUT_MIN);
      const n2e = Math.min(windowEndMin, dEnd);
      if (n2e > n2s) {
        ctx.fillStyle = "rgba(8, 11, 16, 0.68)";
        ctx.fillRect(laneX, minToY(n2s), laneW, minToY(n2e) - minToY(n2s));
      }

      const yDay = Math.round(minToY(Math.max(windowStartMin, dStart))) + 0.5;
      ctx.strokeStyle = "#38485c";
      ctx.beginPath();
      ctx.moveTo(10, yDay);
      ctx.lineTo(laneX + laneW, yDay);
      ctx.stroke();

      ctx.fillStyle = "#e6edf3";
      ctx.font = "700 10px system-ui, sans-serif";
      drawClippedText(ctx, formatDayHeaderItalian(baseDate, d), 10, yDay + 12, rulerW - 4);
    }
  }

  const windowSpan = windowEndMin - windowStartMin;
  if (windowSpan <= 1440) {
    const tickStep = mobileZoom === "FOCUS_2H" ? 30 : 60;
    const firstTick = Math.ceil(windowStartMin / tickStep) * tickStep;
    ctx.font = "10px ui-monospace, SFMono-Regular, Consolas, monospace";
    for (let t = firstTick; t <= windowEndMin; t += tickStep) {
      const y = Math.round(minToY(t)) + 0.5;
      ctx.strokeStyle = t % 60 === 0 ? "#263040" : "#1c2430";
      ctx.beginPath();
      ctx.moveTo(laneX - 4, y);
      ctx.lineTo(laneX + laneW, y);
      ctx.stroke();

      ctx.fillStyle = "#8b949e";
      ctx.fillText(formatClockOnlyMin(t), 12, y + 4);
    }
  }

  for (const anc of props.anchors) {
    if (anc.isAllDay || anc.isTransparent || anc.class === "REFERENCE_HEADER") {
      continue;
    }
    const effStart = anc.startMin - anc.preBufferMin;
    const effEnd = anc.endMin + anc.postBufferMin;
    if (effEnd <= windowStartMin || effStart >= windowEndMin) {
      continue;
    }

    const bufStartY = minToY(effStart);
    const coreStartY = minToY(anc.startMin);
    const coreEndY = minToY(anc.endMin);
    const bufEndY = minToY(effEnd);

    if (coreStartY > bufStartY) {
      ctx.fillStyle = "rgba(210, 153, 34, 0.22)";
      ctx.fillRect(laneX + 6, bufStartY, laneW - 12, coreStartY - bufStartY);
    }
    if (bufEndY > coreEndY) {
      ctx.fillStyle = "rgba(210, 153, 34, 0.22)";
      ctx.fillRect(laneX + 6, coreEndY, laneW - 12, bufEndY - coreEndY);
    }

    if (anc.endMin > windowStartMin && anc.startMin < windowEndMin) {
      const h = Math.max(4, coreEndY - coreStartY);
      ctx.fillStyle = "#2d3b4e";
      ctx.strokeStyle = "#7998bd";
      ctx.fillRect(laneX + 6, coreStartY, laneW - 12, h);
      ctx.strokeRect(laneX + 6, coreStartY, laneW - 12, h);

      if (h >= 14) {
        const label =
          anc.title !== undefined && anc.title.length > 0 ? anc.title : `Ancora ${anc.id}`;
        ctx.fillStyle = "#e6edf3";
        ctx.font = "600 11px system-ui, sans-serif";
        drawClippedText(
          ctx,
          `${label} (${formatClockOnlyMin(anc.startMin)}-${formatClockOnlyMin(anc.endMin)})`,
          laneX + 12,
          coreStartY + Math.min(15, h - 3),
          Math.max(40, laneW - 24),
        );
      }
    }
  }

  const slicesByClip = groupSlicesByClip(props.scheduledSlices);
  for (const [, clipSlices] of slicesByClip) {
    if (clipSlices.length < 2) {
      continue;
    }
    for (let i = 0; i < clipSlices.length - 1; i += 1) {
      const upper = clipSlices[i];
      const lower = clipSlices[i + 1];
      if (upper === undefined || lower === undefined) {
        continue;
      }
      if (lower.startMin <= windowStartMin || upper.endMin >= windowEndMin) {
        continue;
      }
      const yFrom = minToY(upper.endMin);
      const yTo = minToY(lower.startMin);
      if (yTo <= yFrom + 1) {
        continue;
      }
      const bridgeX = laneX + laneW - 14;
      ctx.save();
      ctx.strokeStyle = "rgba(88, 166, 255, 0.78)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(bridgeX, yFrom);
      ctx.lineTo(bridgeX, yTo);
      ctx.stroke();
      ctx.restore();
    }
  }

  const sliceTotalsByClip = countSlicesPerClip(props.scheduledSlices);
  for (const slice of props.scheduledSlices) {
    if (slice.endMin <= windowStartMin || slice.startMin >= windowEndMin) {
      continue;
    }
    const y1 = minToY(slice.startMin);
    const y2 = minToY(slice.endMin);
    const height = Math.max(4, y2 - y1 - 1.5);

    ctx.fillStyle = "#1f6feb";
    ctx.strokeStyle = "#58a6ff";
    ctx.fillRect(laneX + 6, y1 + 0.75, laneW - 12, height);
    ctx.strokeRect(laneX + 6, y1 + 0.75, laneW - 12, height);

    if (height >= 15) {
      const task = props.tasksById.get(slice.clipId);
      const baseTitle = task !== undefined ? task.title : slice.clipId;
      const totalParts = sliceTotalsByClip.get(slice.clipId) ?? 1;
      const partSuffix = totalParts > 1 ? ` (${slice.sliceIndex + 1}/${totalParts})` : "";

      ctx.fillStyle = "#ffffff";
      ctx.font = "600 11px system-ui, sans-serif";
      drawClippedText(
        ctx,
        `${baseTitle}${partSuffix} [${slice.durationMin}m]`,
        laneX + 12,
        y1 + Math.min(14, height - 2),
        Math.max(40, laneW - 24),
      );
      if (height >= 32) {
        ctx.fillStyle = "#c9d1d9";
        ctx.font = "10px ui-monospace, monospace";
        drawClippedText(
          ctx,
          `${formatClockOnlyMin(slice.startMin)}-${formatClockOnlyMin(slice.endMin)}`,
          laneX + 12,
          y1 + 28,
          Math.max(40, laneW - 24),
        );
      }
    }
  }

  if (ghostSlices.length > 0) {
    ctx.save();
    for (const ghost of ghostSlices) {
      if (ghost.endMin <= windowStartMin || ghost.startMin >= windowEndMin) {
        continue;
      }
      const gy1 = minToY(ghost.startMin);
      const gy2 = minToY(ghost.endMin);
      const gh = Math.max(4, gy2 - gy1 - 2);

      ctx.fillStyle = "rgba(121, 192, 255, 0.16)";
      ctx.fillRect(laneX + 4, gy1 + 1, laneW - 8, gh);

      ctx.strokeStyle = "rgba(165, 214, 255, 0.94)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(laneX + 4, gy1 + 1, laneW - 8, gh);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  if (props.playheadMin > windowStartMin) {
    const playheadY = minToY(Math.min(windowEndMin, props.playheadMin));
    if (playheadY > padTop) {
      ctx.fillStyle = "rgba(10, 13, 18, 0.56)";
      ctx.fillRect(laneX, padTop, laneW, playheadY - padTop);
    }
  }

  if (props.playheadMin >= windowStartMin && props.playheadMin <= windowEndMin) {
    const playheadY = minToY(props.playheadMin);
    ctx.strokeStyle = "#f0f6fc";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(laneX - 6, playheadY);
    ctx.lineTo(laneX + laneW + 4, playheadY);
    ctx.stroke();
  }
}

function collectReferenceHeaderLabels(anchors: readonly SessionAnchor[]): string[] {
  const labels: string[] = [];
  for (const anc of anchors) {
    if (anc.isAllDay || anc.isTransparent || anc.class === "REFERENCE_HEADER") {
      labels.push(anc.title !== undefined && anc.title.length > 0 ? anc.title : anc.id);
    }
  }
  return labels;
}

function countSlicesPerClip(slices: readonly ScheduledSlice[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const sl of slices) {
    counts.set(sl.clipId, (counts.get(sl.clipId) ?? 0) + 1);
  }
  return counts;
}

function groupSlicesByClip(slices: readonly ScheduledSlice[]): Map<string, ScheduledSlice[]> {
  const grouped = new Map<string, ScheduledSlice[]>();
  for (const sl of slices) {
    const list = grouped.get(sl.clipId);
    if (list !== undefined) {
      list.push(sl);
    } else {
      grouped.set(sl.clipId, [sl]);
    }
  }
  for (const [, list] of grouped) {
    list.sort((a, b) => a.sliceIndex - b.sliceIndex);
  }
  return grouped;
}

function drawClippedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidthPx: number,
): void {
  if (maxWidthPx <= 8 || text.length === 0) {
    return;
  }
  if (typeof ctx.measureText !== "function") {
    ctx.fillText(text, x, y);
    return;
  }
  if (ctx.measureText(text).width <= maxWidthPx) {
    ctx.fillText(text, x, y);
    return;
  }

  const ellipsis = "…";
  if (ctx.measureText(ellipsis).width > maxWidthPx) {
    return;
  }

  let low = 0;
  let high = text.length;
  let best = ellipsis;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const candidate = `${text.slice(0, mid).trimEnd()}${ellipsis}`;
    if (ctx.measureText(candidate).width <= maxWidthPx) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  ctx.fillText(best, x, y);
}
