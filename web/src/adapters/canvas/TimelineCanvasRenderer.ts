import {
  formatTimecodeMin,
  type MobileZoomPreset,
  resolveVisibleTimeWindow,
  type SessionAnchor,
  type StorylineTask,
  type ViewLayout,
} from "../../domain/sessionFsm";
import type { ScheduledSlice } from "../../domain/solver";

export const DESKTOP_CANVAS_CSS_HEIGHT = 248;
export const MOBILE_CANVAS_CSS_HEIGHT = 460;

const HORIZONTAL_PAD_X = 20;
const VERTICAL_PAD_TOP = 38;
const VERTICAL_PAD_BOTTOM = 20;

export interface CanvasTimelineRenderProps {
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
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
  readonly snapStepMin?: number;
}

export function canvasCoordToMinute(params: CanvasCoordConversionParams): number {
  const { windowStartMin, windowEndMin } = resolveVisibleTimeWindow({
    dayInPointMin: params.dayInPointMin,
    dayOutPointMin: params.dayOutPointMin,
    playheadMin: params.playheadMin,
    viewLayout: params.viewLayout,
    mobileZoom: params.mobileZoom,
  });

  const spanMin = Math.max(1, windowEndMin - windowStartMin);
  let ratio = 0;

  if (params.viewLayout === "DESKTOP_HORIZONTAL") {
    const usableW = Math.max(1, params.cssWidth - HORIZONTAL_PAD_X * 2);
    ratio = Math.max(0, Math.min(1, (params.offsetX - HORIZONTAL_PAD_X) / usableW));
  } else {
    const usableH = Math.max(1, params.cssHeight - VERTICAL_PAD_TOP - VERTICAL_PAD_BOTTOM);
    ratio = Math.max(0, Math.min(1, (params.offsetY - VERTICAL_PAD_TOP) / usableH));
  }

  const rawMin = windowStartMin + ratio * spanMin;
  const step = Math.max(1, Math.trunc(params.snapStepMin ?? 1));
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

  const dpr = window.devicePixelRatio || 1;
  const cssWidth = Math.max(
    280,
    canvas.clientWidth || (viewLayout === "MOBILE_VERTICAL" ? 380 : 920),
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
    renderMobileVerticalStrip(ctx, cssWidth, cssHeight, props, mobileZoom, ghostSlices);
  } else {
    renderDesktopHorizontalStrip(ctx, cssWidth, cssHeight, props, ghostSlices);
  }

  ctx.restore();
}

function renderDesktopHorizontalStrip(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  props: CanvasTimelineRenderProps,
  ghostSlices: readonly ScheduledSlice[],
): void {
  ctx.fillStyle = "#11161d";
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const padLeft = HORIZONTAL_PAD_X;
  const padRight = HORIZONTAL_PAD_X;
  const usableW = Math.max(1, cssWidth - padLeft - padRight);
  const spanMin = Math.max(1, props.dayOutPointMin - props.dayInPointMin);

  const minToX = (m: number): number => {
    const clamped = Math.max(props.dayInPointMin, Math.min(props.dayOutPointMin, m));
    return padLeft + ((clamped - props.dayInPointMin) / spanMin) * usableW;
  };

  // 1. Timecode Ruler (hourly major ticks + 30m minor ticks)
  ctx.strokeStyle = "#263040";
  ctx.fillStyle = "#8b949e";
  ctx.font = "11px ui-monospace, SFMono-Regular, Consolas, monospace";
  ctx.lineWidth = 1;

  const firstHalfHour = Math.ceil(props.dayInPointMin / 30) * 30;
  for (let t = firstHalfHour; t <= props.dayOutPointMin; t += 30) {
    const x = Math.round(minToX(t)) + 0.5;
    const isHour = t % 60 === 0;
    ctx.strokeStyle = isHour ? "#263040" : "#1c2430";
    ctx.beginPath();
    ctx.moveTo(x, isHour ? 24 : 52);
    ctx.lineTo(x, cssHeight - 12);
    ctx.stroke();
    if (isHour) {
      ctx.fillText(formatTimecodeMin(t), x - 16, 16);
    }
  }

  // 2. Reference Header Strip (All-Day & Transparent non-blocking items)
  const refY = 26;
  const refH = 22;
  ctx.fillStyle = "#151d27";
  ctx.strokeStyle = "#253343";
  ctx.fillRect(padLeft, refY, usableW, refH);
  ctx.strokeRect(padLeft, refY, usableW, refH);

  const referenceLabels = collectReferenceHeaderLabels(props.anchors);
  ctx.fillStyle = "#9fb1c6";
  ctx.font = "11px system-ui, -apple-system, sans-serif";
  const refSummary =
    referenceLabels.length > 0
      ? `INTESTAZIONE RIF.: ${referenceLabels.join("  •  ")}`
      : "INTESTAZIONE RIF.: Nessun evento giornaliero o trasparente";
  drawClippedText(ctx, refSummary, padLeft + 8, refY + 15, Math.max(40, usableW - 16));

  // 3. Track Lane 1: Fixed Timecode Anchors + J/L Pre/Post Transition Buffers
  const anchorY = 56;
  const anchorH = 56;
  ctx.fillStyle = "#161d26";
  ctx.fillRect(padLeft, anchorY, usableW, anchorH);

  for (const anc of props.anchors) {
    if (anc.isAllDay || anc.isTransparent || anc.class === "REFERENCE_HEADER") {
      continue;
    }
    const bufStartX = minToX(anc.startMin - anc.preBufferMin);
    const coreStartX = minToX(anc.startMin);
    const coreEndX = minToX(anc.endMin);
    const bufEndX = minToX(anc.endMin + anc.postBufferMin);

    if (coreStartX > bufStartX) {
      const bw = coreStartX - bufStartX;
      ctx.fillStyle = "rgba(210, 153, 34, 0.24)";
      ctx.strokeStyle = "rgba(210, 153, 34, 0.62)";
      ctx.fillRect(bufStartX, anchorY + 4, bw, anchorH - 8);
      ctx.strokeRect(bufStartX, anchorY + 4, bw, anchorH - 8);
      if (bw >= 14) {
        ctx.fillStyle = "#e3b341";
        ctx.font = "600 10px ui-monospace, monospace";
        ctx.fillText("J", bufStartX + 3, anchorY + 16);
      }
    }

    if (bufEndX > coreEndX) {
      const bw = bufEndX - coreEndX;
      ctx.fillStyle = "rgba(210, 153, 34, 0.24)";
      ctx.strokeStyle = "rgba(210, 153, 34, 0.62)";
      ctx.fillRect(coreEndX, anchorY + 4, bw, anchorH - 8);
      ctx.strokeRect(coreEndX, anchorY + 4, bw, anchorH - 8);
      if (bw >= 14) {
        ctx.fillStyle = "#e3b341";
        ctx.font = "600 10px ui-monospace, monospace";
        ctx.fillText("L", bufEndX - 10, anchorY + 16);
      }
    }

    const coreW = Math.max(3, coreEndX - coreStartX);
    ctx.fillStyle = "#2d3b4e";
    ctx.strokeStyle = anc.class === "HARD_LOCKED_ANCHOR" ? "#7998bd" : "#58789e";
    ctx.lineWidth = 1.25;
    ctx.fillRect(coreStartX, anchorY + 4, coreW, anchorH - 8);
    ctx.strokeRect(coreStartX, anchorY + 4, coreW, anchorH - 8);
    ctx.lineWidth = 1;

    if (coreW > 36) {
      const label =
        anc.title !== undefined && anc.title.length > 0 ? anc.title : `Ancora ${anc.id}`;
      ctx.fillStyle = "#e6edf3";
      ctx.font = "600 12px system-ui, sans-serif";
      drawClippedText(ctx, label, coreStartX + 6, anchorY + 24, Math.max(18, coreW - 12));
      ctx.fillStyle = "#b1bac4";
      ctx.font = "11px ui-monospace, monospace";
      drawClippedText(
        ctx,
        `${formatTimecodeMin(anc.startMin)}-${formatTimecodeMin(anc.endMin)}`,
        coreStartX + 6,
        anchorY + 41,
        Math.max(18, coreW - 12),
      );
    }
  }

  // 4. Track Lane 2: Single 1D Primary Magnetic Storyline
  const storyY = 124;
  const storyH = 84;
  ctx.fillStyle = "#161d26";
  ctx.fillRect(padLeft, storyY, usableW, storyH);

  const sliceTotalsByClip = countSlicesPerClip(props.scheduledSlices);

  // 4a. Subtle Auto-Split bridge connectors linking sliceIndex k -> k+1 across anchors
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
      const xFrom = minToX(leftSlice.endMin);
      const xTo = minToX(rightSlice.startMin);
      if (xTo <= xFrom + 1) {
        continue;
      }
      const bridgeY = storyY + 12;
      ctx.save();
      ctx.strokeStyle = "rgba(88, 166, 255, 0.78)";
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

  // 4b. Scheduled Storyline Slices
  for (const slice of props.scheduledSlices) {
    const x1 = minToX(slice.startMin);
    const x2 = minToX(slice.endMin);
    const width = Math.max(3, x2 - x1 - 2);

    ctx.fillStyle = "#1f6feb";
    ctx.strokeStyle = "#58a6ff";
    ctx.lineWidth = 1;
    ctx.fillRect(x1 + 1, storyY + 18, width, storyH - 26);
    ctx.strokeRect(x1 + 1, storyY + 18, width, storyH - 26);

    if (width > 42) {
      const task = props.tasksById.get(slice.clipId);
      const baseTitle = task !== undefined ? task.title : slice.clipId;
      const totalParts = sliceTotalsByClip.get(slice.clipId) ?? 1;
      const partSuffix = totalParts > 1 ? ` (${slice.sliceIndex + 1}/${totalParts})` : "";

      ctx.fillStyle = "#ffffff";
      ctx.font = "600 12px system-ui, sans-serif";
      drawClippedText(
        ctx,
        `${baseTitle}${partSuffix} [${slice.durationMin}m]`,
        x1 + 7,
        storyY + 42,
        Math.max(20, width - 14),
      );
      ctx.fillStyle = "#c9d1d9";
      ctx.font = "11px ui-monospace, monospace";
      drawClippedText(
        ctx,
        `${formatTimecodeMin(slice.startMin)}-${formatTimecodeMin(slice.endMin)}`,
        x1 + 7,
        storyY + 60,
        Math.max(20, width - 14),
      );
    }
  }

  // 4c. Static Translucent Inline 1D Ghost Collision Preview (strictly on the single 1D Storyline lane)
  if (ghostSlices.length > 0) {
    ctx.save();
    for (const ghost of ghostSlices) {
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

      if (gw > 56) {
        ctx.fillStyle = "#d2ebff";
        ctx.font = "600 10px ui-monospace, monospace";
        drawClippedText(
          ctx,
          `ALT ${formatTimecodeMin(ghost.startMin)}-${formatTimecodeMin(ghost.endMin)}`,
          gx1 + 6,
          storyY + 28,
          Math.max(24, gw - 12),
        );
      }
    }
    ctx.restore();
  }

  // 5. Past-Dimming Playhead Overlay (desaturates elapsed window neutrally)
  const playheadX = minToX(props.playheadMin);
  if (playheadX > padLeft) {
    ctx.fillStyle = "rgba(10, 13, 18, 0.56)";
    ctx.fillRect(padLeft, anchorY - 2, playheadX - padLeft, cssHeight - anchorY - 12);
  }

  // 6. Playhead Cursor Line & Top Cap
  ctx.strokeStyle = "#f0f6fc";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(playheadX, refY + refH + 2);
  ctx.lineTo(playheadX, cssHeight - 10);
  ctx.stroke();

  ctx.fillStyle = "#f0f6fc";
  ctx.beginPath();
  ctx.moveTo(playheadX - 5, refY + refH + 2);
  ctx.lineTo(playheadX + 5, refY + refH + 2);
  ctx.lineTo(playheadX, refY + refH + 9);
  ctx.closePath();
  ctx.fill();
}

function renderMobileVerticalStrip(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  props: CanvasTimelineRenderProps,
  mobileZoom: MobileZoomPreset,
  ghostSlices: readonly ScheduledSlice[],
): void {
  ctx.fillStyle = "#11161d";
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const { windowStartMin, windowEndMin } = resolveVisibleTimeWindow({
    dayInPointMin: props.dayInPointMin,
    dayOutPointMin: props.dayOutPointMin,
    playheadMin: props.playheadMin,
    viewLayout: "MOBILE_VERTICAL",
    mobileZoom,
  });

  const padTop = VERTICAL_PAD_TOP;
  const padBottom = VERTICAL_PAD_BOTTOM;
  const usableH = Math.max(1, cssHeight - padTop - padBottom);
  const spanMin = Math.max(1, windowEndMin - windowStartMin);

  const rulerW = 58;
  const laneX = rulerW + 6;
  const laneW = Math.max(120, cssWidth - laneX - 14);

  const minToY = (m: number): number => {
    const clamped = Math.max(windowStartMin, Math.min(windowEndMin, m));
    return padTop + ((clamped - windowStartMin) / spanMin) * usableH;
  };

  // 1. Top Reference Header & Active Zoom Window Banner
  const zoomLabel =
    mobileZoom === "FOCUS_2H"
      ? "Focus 2h"
      : mobileZoom === "WORKDAY_8H"
        ? "Giornata 8h"
        : "Giornata Intera";
  const referenceLabels = collectReferenceHeaderLabels(props.anchors);
  ctx.fillStyle = "#151d27";
  ctx.fillRect(10, 8, cssWidth - 20, 22);
  ctx.strokeStyle = "#253343";
  ctx.strokeRect(10, 8, cssWidth - 20, 22);

  ctx.fillStyle = "#9fb1c6";
  ctx.font = "11px system-ui, sans-serif";
  const headerText =
    referenceLabels.length > 0
      ? `${zoomLabel} (${formatTimecodeMin(windowStartMin)}-${formatTimecodeMin(windowEndMin)}) • RIF.: ${referenceLabels.join(", ")}`
      : `${zoomLabel} (${formatTimecodeMin(windowStartMin)}-${formatTimecodeMin(windowEndMin)}) • Timeline Verticale 1-Pollice`;
  drawClippedText(ctx, headerText, 16, 23, Math.max(60, cssWidth - 32));

  // 2. Single-Thumb Vertical Track Background & Timecode Ticks
  ctx.fillStyle = "#161d26";
  ctx.fillRect(laneX, padTop, laneW, usableH);

  const tickStep = mobileZoom === "FOCUS_2H" ? 30 : 60;
  const firstTick = Math.ceil(windowStartMin / tickStep) * tickStep;
  ctx.font = "11px ui-monospace, SFMono-Regular, Consolas, monospace";
  ctx.lineWidth = 1;

  for (let t = firstTick; t <= windowEndMin; t += tickStep) {
    const y = Math.round(minToY(t)) + 0.5;
    ctx.strokeStyle = t % 60 === 0 ? "#263040" : "#1c2430";
    ctx.beginPath();
    ctx.moveTo(laneX - 4, y);
    ctx.lineTo(laneX + laneW, y);
    ctx.stroke();

    ctx.fillStyle = "#8b949e";
    ctx.fillText(formatTimecodeMin(t), 12, y + 4);
  }

  // 3. Anchors + J/L Pre/Post Buffers inside visible zoom window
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

      if (h >= 18) {
        const label =
          anc.title !== undefined && anc.title.length > 0 ? anc.title : `Anchor ${anc.id}`;
        ctx.fillStyle = "#e6edf3";
        ctx.font = "600 12px system-ui, sans-serif";
        drawClippedText(
          ctx,
          `${label} (${formatTimecodeMin(anc.startMin)}-${formatTimecodeMin(anc.endMin)})`,
          laneX + 14,
          coreStartY + Math.min(18, h - 4),
          Math.max(40, laneW - 28),
        );
      }
    }
  }

  // 4. Auto-Split Vertical Bridge Connectors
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

  // 5. Scheduled Storyline Blocks (wide single-thumb blocks)
  const sliceTotalsByClip = countSlicesPerClip(props.scheduledSlices);
  for (const slice of props.scheduledSlices) {
    if (slice.endMin <= windowStartMin || slice.startMin >= windowEndMin) {
      continue;
    }
    const y1 = minToY(slice.startMin);
    const y2 = minToY(slice.endMin);
    const height = Math.max(4, y2 - y1 - 2);

    ctx.fillStyle = "#1f6feb";
    ctx.strokeStyle = "#58a6ff";
    ctx.fillRect(laneX + 6, y1 + 1, laneW - 12, height);
    ctx.strokeRect(laneX + 6, y1 + 1, laneW - 12, height);

    if (height >= 20) {
      const task = props.tasksById.get(slice.clipId);
      const baseTitle = task !== undefined ? task.title : slice.clipId;
      const totalParts = sliceTotalsByClip.get(slice.clipId) ?? 1;
      const partSuffix = totalParts > 1 ? ` (${slice.sliceIndex + 1}/${totalParts})` : "";

      ctx.fillStyle = "#ffffff";
      ctx.font = "600 12px system-ui, sans-serif";
      drawClippedText(
        ctx,
        `${baseTitle}${partSuffix} [${slice.durationMin}m]`,
        laneX + 14,
        y1 + 16,
        Math.max(40, laneW - 28),
      );
      if (height >= 36) {
        ctx.fillStyle = "#c9d1d9";
        ctx.font = "11px ui-monospace, monospace";
        drawClippedText(
          ctx,
          `${formatTimecodeMin(slice.startMin)}-${formatTimecodeMin(slice.endMin)}`,
          laneX + 14,
          y1 + 31,
          Math.max(40, laneW - 28),
        );
      }
    }
  }

  // 6. Inline Static Translucent Ghost Collision Outline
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

  // 7. Past-Dimming Playhead Overlay & Horizontal Playhead Line
  const playheadY = minToY(props.playheadMin);
  if (playheadY > padTop) {
    ctx.fillStyle = "rgba(10, 13, 18, 0.56)";
    ctx.fillRect(laneX, padTop, laneW, playheadY - padTop);
  }

  ctx.strokeStyle = "#f0f6fc";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(laneX - 6, playheadY);
  ctx.lineTo(laneX + laneW + 4, playheadY);
  ctx.stroke();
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
