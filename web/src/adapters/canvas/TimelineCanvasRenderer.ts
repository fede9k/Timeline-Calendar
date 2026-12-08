import { formatTimecodeMin, type StorylineTask } from "../../domain/sessionFsm";
import type { Anchor, ScheduledSlice } from "../../domain/solver";

export interface CanvasTimelineRenderProps {
  readonly dayInPointMin: number;
  readonly dayOutPointMin: number;
  readonly playheadMin: number;
  readonly anchors: readonly Anchor[];
  readonly scheduledSlices: readonly ScheduledSlice[];
  readonly tasksById: ReadonlyMap<string, StorylineTask>;
}

export function renderProportionalTimelineCanvas(
  canvas: HTMLCanvasElement,
  props: CanvasTimelineRenderProps,
): void {
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return;
  }

  const dpr = window.devicePixelRatio || 1;
  const cssWidth = Math.max(320, canvas.clientWidth || 920);
  const cssHeight = 220;

  const targetPixelW = Math.round(cssWidth * dpr);
  const targetPixelH = Math.round(cssHeight * dpr);
  if (canvas.width !== targetPixelW || canvas.height !== targetPixelH) {
    canvas.width = targetPixelW;
    canvas.height = targetPixelH;
  }

  ctx.save();
  ctx.scale(dpr, dpr);

  // Background
  ctx.fillStyle = "#11161d";
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const padLeft = 20;
  const padRight = 20;
  const usableW = cssWidth - padLeft - padRight;
  const spanMin = Math.max(1, props.dayOutPointMin - props.dayInPointMin);

  const minToX = (m: number): number => {
    const clamped = Math.max(props.dayInPointMin, Math.min(props.dayOutPointMin, m));
    return padLeft + ((clamped - props.dayInPointMin) / spanMin) * usableW;
  };

  // Timecode ruler ticks every 60 minutes
  ctx.strokeStyle = "#263040";
  ctx.fillStyle = "#8b949e";
  ctx.font = "11px ui-monospace, SFMono-Regular, Consolas, monospace";
  ctx.lineWidth = 1;

  const firstHour = Math.ceil(props.dayInPointMin / 60) * 60;
  for (let t = firstHour; t <= props.dayOutPointMin; t += 60) {
    const x = Math.round(minToX(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 26);
    ctx.lineTo(x, cssHeight - 14);
    ctx.stroke();
    ctx.fillText(formatTimecodeMin(t), x - 16, 18);
  }

  // Track Lane 1: Fixed Timecode Anchors + J/L Buffer Handles
  const anchorY = 42;
  const anchorH = 54;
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

    // Pre/Post J/L Transition Buffer shading
    if (coreStartX > bufStartX) {
      ctx.fillStyle = "rgba(210, 153, 34, 0.24)";
      ctx.fillRect(bufStartX, anchorY + 4, coreStartX - bufStartX, anchorH - 8);
    }
    if (bufEndX > coreEndX) {
      ctx.fillStyle = "rgba(210, 153, 34, 0.24)";
      ctx.fillRect(coreEndX, anchorY + 4, bufEndX - coreEndX, anchorH - 8);
    }

    // Core Anchor block
    ctx.fillStyle = "#2d3b4e";
    ctx.strokeStyle = "#6e88a8";
    ctx.fillRect(coreStartX, anchorY + 4, Math.max(2, coreEndX - coreStartX), anchorH - 8);
    ctx.strokeRect(coreStartX, anchorY + 4, Math.max(2, coreEndX - coreStartX), anchorH - 8);

    ctx.fillStyle = "#e6edf3";
    ctx.font = "12px system-ui, sans-serif";
    ctx.fillText(
      `Anchor ${anc.id} (${formatTimecodeMin(anc.startMin)}-${formatTimecodeMin(anc.endMin)})`,
      coreStartX + 6,
      anchorY + 32,
    );
  }

  // Track Lane 2: 1D Primary Magnetic Storyline
  const storyY = 116;
  const storyH = 72;
  ctx.fillStyle = "#161d26";
  ctx.fillRect(padLeft, storyY, usableW, storyH);

  for (const slice of props.scheduledSlices) {
    const x1 = minToX(slice.startMin);
    const x2 = minToX(slice.endMin);
    const width = Math.max(3, x2 - x1 - 2);

    ctx.fillStyle = "#1f6feb";
    ctx.strokeStyle = "#58a6ff";
    ctx.fillRect(x1 + 1, storyY + 6, width, storyH - 12);
    ctx.strokeRect(x1 + 1, storyY + 6, width, storyH - 12);

    if (width > 44) {
      const task = props.tasksById.get(slice.clipId);
      const label = task !== undefined ? task.title : slice.clipId;
      ctx.fillStyle = "#ffffff";
      ctx.font = "600 12px system-ui, sans-serif";
      ctx.fillText(
        `${label} [${slice.durationMin}m]`,
        x1 + 8,
        storyY + 34,
        Math.max(20, width - 14),
      );
      ctx.fillStyle = "#c9d1d9";
      ctx.font = "11px ui-monospace, monospace";
      ctx.fillText(
        `${formatTimecodeMin(slice.startMin)}-${formatTimecodeMin(slice.endMin)}`,
        x1 + 8,
        storyY + 52,
        Math.max(20, width - 14),
      );
    }
  }

  // Past-Dimming Playhead Overlay (desaturates elapsed time without punitive visuals)
  const playheadX = minToX(props.playheadMin);
  if (playheadX > padLeft) {
    ctx.fillStyle = "rgba(10, 13, 18, 0.56)";
    ctx.fillRect(padLeft, 34, playheadX - padLeft, cssHeight - 44);
  }

  // Playhead Cursor Line
  ctx.strokeStyle = "#f0f6fc";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(playheadX, 24);
  ctx.lineTo(playheadX, cssHeight - 10);
  ctx.stroke();

  ctx.restore();
}
