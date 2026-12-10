import { type Dispatch, type MutableRefObject, useCallback, useEffect, useRef } from "react";
import {
  type CalendarSessionAction,
  type CalendarSessionState,
  clampViewportSpan,
} from "../../domain/calendarSession";

const TRANSITION_DURATION_MS = 150;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useViewportTransition(
  stateRef: MutableRefObject<CalendarSessionState>,
  rawDispatch: Dispatch<CalendarSessionAction>,
): {
  readonly animateViewportTo: (targetStartMin: number, targetSpanMin: number) => void;
  readonly cancelViewportAnimation: () => void;
} {
  const rafIdRef = useRef<number | null>(null);

  const cancelViewportAnimation = useCallback(() => {
    if (rafIdRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  const animateViewportTo = useCallback(
    (rawTargetStartMin: number, rawTargetSpanMin: number) => {
      cancelViewportAnimation();
      const targetStart = Math.round(rawTargetStartMin);
      const targetSpan = clampViewportSpan(rawTargetSpanMin);
      const fromStart = stateRef.current.viewportStartMin;
      const fromSpan = stateRef.current.viewportSpanMin;

      if (fromStart === targetStart && fromSpan === targetSpan) {
        return;
      }

      if (
        prefersReducedMotion() ||
        typeof window === "undefined" ||
        typeof window.requestAnimationFrame !== "function"
      ) {
        rawDispatch({
          type: "SET_VIEWPORT",
          viewportStartMin: targetStart,
          viewportSpanMin: targetSpan,
        });
        return;
      }

      const startTs = performance.now();
      const step = (nowTs: number): void => {
        const elapsed = Math.max(0, nowTs - startTs);
        const progress = Math.min(1, elapsed / TRANSITION_DURATION_MS);
        const eased = 1 - Math.pow(1 - progress, 3);

        const curStart = Math.round(fromStart + (targetStart - fromStart) * eased);
        const curSpan = clampViewportSpan(fromSpan + (targetSpan - fromSpan) * eased);
        rawDispatch({
          type: "SET_VIEWPORT",
          viewportStartMin: curStart,
          viewportSpanMin: curSpan,
        });

        if (progress < 1) {
          rafIdRef.current = window.requestAnimationFrame(step);
        } else {
          rafIdRef.current = null;
        }
      };

      rafIdRef.current = window.requestAnimationFrame(step);
    },
    [cancelViewportAnimation, rawDispatch, stateRef],
  );

  useEffect(() => cancelViewportAnimation, [cancelViewportAnimation]);

  return { animateViewportTo, cancelViewportAnimation };
}
