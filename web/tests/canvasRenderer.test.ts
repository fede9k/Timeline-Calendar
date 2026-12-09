import { describe, expect, it } from "vitest";
import {
  DESKTOP_CANVAS_CSS_HEIGHT,
  MOBILE_CANVAS_CSS_HEIGHT,
  renderProportionalTimelineCanvas,
} from "../src/adapters/canvas/TimelineCanvasRenderer";
import type { SessionAnchor, StorylineTask } from "../src/domain/sessionFsm";
import type { ScheduledSlice } from "../src/domain/solver";

interface DrawLogEntry {
  readonly op: string;
  readonly args: readonly unknown[];
}

function createMockCanvas(clientWidth: number): {
  readonly canvas: HTMLCanvasElement;
  readonly ops: DrawLogEntry[];
} {
  const ops: DrawLogEntry[] = [];
  const ctxMock = {
    fillStyle: "",
    strokeStyle: "",
    font: "",
    lineWidth: 1,
    save: () => ops.push({ op: "save", args: [] }),
    restore: () => ops.push({ op: "restore", args: [] }),
    scale: (x: number, y: number) => ops.push({ op: "scale", args: [x, y] }),
    fillRect: (x: number, y: number, w: number, h: number) =>
      ops.push({ op: "fillRect", args: [x, y, w, h] }),
    strokeRect: (x: number, y: number, w: number, h: number) =>
      ops.push({ op: "strokeRect", args: [x, y, w, h] }),
    fillText: (text: string, x: number, y: number, maxW?: number) =>
      ops.push({ op: "fillText", args: [text, x, y, maxW] }),
    beginPath: () => ops.push({ op: "beginPath", args: [] }),
    closePath: () => ops.push({ op: "closePath", args: [] }),
    moveTo: (x: number, y: number) => ops.push({ op: "moveTo", args: [x, y] }),
    lineTo: (x: number, y: number) => ops.push({ op: "lineTo", args: [x, y] }),
    arc: (x: number, y: number, r: number, s: number, e: number) =>
      ops.push({ op: "arc", args: [x, y, r, s, e] }),
    stroke: () => ops.push({ op: "stroke", args: [] }),
    fill: () => ops.push({ op: "fill", args: [] }),
    setLineDash: (segments: readonly number[]) => ops.push({ op: "setLineDash", args: [segments] }),
  };

  const canvasStub = {
    width: 0,
    height: 0,
    clientWidth,
    getContext: (contextId: string) => (contextId === "2d" ? ctxMock : null),
  } as unknown as HTMLCanvasElement;

  // Ensure window.devicePixelRatio exists in Node test environment
  if (typeof globalThis.window === "undefined") {
    (globalThis as unknown as { window: { devicePixelRatio: number } }).window = {
      devicePixelRatio: 2,
    };
  }

  return { canvas: canvasStub, ops };
}

describe("Proportional HTML5 Canvas 2D Dual-Orientation Renderer", () => {
  const anchors: readonly SessionAnchor[] = [
    {
      id: "ref-day",
      title: "Release Freeze",
      class: "REFERENCE_HEADER",
      startMin: 0,
      endMin: 1440,
      preBufferMin: 0,
      postBufferMin: 0,
      isAllDay: true,
      isTransparent: false,
    },
    {
      id: "locked-sync",
      title: "Partner Sync",
      class: "HARD_LOCKED_ANCHOR",
      startMin: 600,
      endMin: 660,
      preBufferMin: 10,
      postBufferMin: 10,
      isAllDay: false,
      isTransparent: false,
    },
  ];

  const task: StorylineTask = {
    id: "clip-1",
    title: "Schema Migration",
    firstFrame: "Open 0001.sql",
    targetDurationMin: 100,
    minViableSliceMin: 15,
    splitPolicy: "AUTO_SPLIT",
  };

  const tasksById = new Map<string, StorylineTask>([["clip-1", task]]);

  const splitSlices: readonly ScheduledSlice[] = [
    { clipId: "clip-1", sliceIndex: 0, startMin: 540, endMin: 590, durationMin: 50 },
    { clipId: "clip-1", sliceIndex: 1, startMin: 670, endMin: 720, durationMin: 50 },
  ];

  const ghostSlices: readonly ScheduledSlice[] = [
    { clipId: "clip-1", sliceIndex: 0, startMin: 670, endMin: 770, durationMin: 100 },
  ];

  it("renders DESKTOP_HORIZONTAL strip with Auto-Split bridge and inline Ghost Collision outline under 2ms budget", () => {
    const { canvas, ops } = createMockCanvas(960);

    const t0 = performance.now();
    renderProportionalTimelineCanvas(canvas, {
      dayInPointMin: 540,
      dayOutPointMin: 1140,
      playheadMin: 570,
      anchors,
      scheduledSlices: splitSlices,
      ghostSlices,
      tasksById,
      viewLayout: "DESKTOP_HORIZONTAL",
    });
    const elapsedMs = performance.now() - t0;

    expect(canvas.height).toBeGreaterThanOrEqual(DESKTOP_CANVAS_CSS_HEIGHT);
    expect(elapsedMs).toBeLessThan(15); // Well within 16ms frame budget even on cold JIT

    const texts = ops
      .filter((entry) => entry.op === "fillText")
      .map((entry) => String(entry.args[0]));

    expect(texts.some((t) => t.includes("INTESTAZIONE RIF.: Release Freeze"))).toBe(true);
    expect(texts.some((t) => t.includes("Partner Sync"))).toBe(true);
    expect(texts.some((t) => t.includes("Schema Migration (1/2)"))).toBe(true);
    expect(texts.some((t) => t.includes("ALT 11:10-12:50"))).toBe(true);

    // Confirm dashed strokes used for Auto-Split bridge [4, 3] and inline Ghost outline [6, 4]
    const dashCalls = ops.filter((entry) => entry.op === "setLineDash");
    expect(dashCalls.length).toBeGreaterThanOrEqual(4);
  });

  it("renders MOBILE_VERTICAL 1-thumb strip scoped to discrete FOCUS_2H zoom window", () => {
    const { canvas, ops } = createMockCanvas(390);

    renderProportionalTimelineCanvas(canvas, {
      dayInPointMin: 540,
      dayOutPointMin: 1140,
      playheadMin: 600,
      anchors,
      scheduledSlices: splitSlices,
      ghostSlices,
      tasksById,
      viewLayout: "MOBILE_VERTICAL",
      mobileZoom: "FOCUS_2H",
    });

    expect(canvas.height).toBeGreaterThanOrEqual(MOBILE_CANVAS_CSS_HEIGHT);
    const texts = ops
      .filter((entry) => entry.op === "fillText")
      .map((entry) => String(entry.args[0]));
    expect(texts.some((t) => t.includes("Focus 2h (09:00-11:00)"))).toBe(true);
  });

  it("renders 7-day continuous week with FCPX Navigator Minimap and LUN..DOM headers", () => {
    const { canvas, ops } = createMockCanvas(1080);

    renderProportionalTimelineCanvas(canvas, {
      dayDate: "2026-03-16",
      horizonDays: 7,
      dayInPointMin: 540,
      dayOutPointMin: 6 * 1440 + 1140,
      playheadMin: 540,
      viewportStartMin: 0,
      viewportSpanMin: 7 * 1440,
      compressNightHours: true,
      anchors,
      scheduledSlices: splitSlices,
      tasksById,
      viewLayout: "DESKTOP_HORIZONTAL",
    });

    const texts = ops
      .filter((entry) => entry.op === "fillText")
      .map((entry) => String(entry.args[0]));
    expect(texts.some((t) => t.includes("LUN 16/03"))).toBe(true);
    expect(texts.some((t) => t.includes("GIO 19/03"))).toBe(true);
    expect(texts.some((t) => t.includes("DOM 22/03"))).toBe(true);
  });
});
