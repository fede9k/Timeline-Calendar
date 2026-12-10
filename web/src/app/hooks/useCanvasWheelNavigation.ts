import { type MutableRefObject, type RefObject, useEffect } from "react";
import type { UseTimelineInteractionsParams } from "./timelineInteractionMath";
import { resolveWheelViewportAction } from "./timelinePointerMove";

export function useCanvasWheelNavigation(
  mainCanvasRef: RefObject<HTMLCanvasElement | null>,
  latestParamsRef: MutableRefObject<UseTimelineInteractionsParams>,
): void {
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (canvas === null) return;

    const onNativeWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const cur = latestParamsRef.current;
      cur.cancelViewportAnimation();
      if (e.altKey && cur.maxScrollTop > 0) {
        cur.setScrollTopPx((prev) => Math.max(0, Math.min(cur.maxScrollTop, prev + e.deltaY)));
        return;
      }
      const rect = canvas.getBoundingClientRect();
      cur.rawDispatch(
        resolveWheelViewportAction({
          shiftKey: e.shiftKey,
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          clientX: e.clientX,
          rectLeft: rect.left,
          rectWidth: rect.width,
          canvasWidth: cur.canvasSize.w,
          viewportSpanMin: cur.state.viewportSpanMin,
        }),
      );
    };

    canvas.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onNativeWheel);
  }, [latestParamsRef, mainCanvasRef]);
}
