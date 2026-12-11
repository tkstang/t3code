import { useEffect, type RefObject } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import { INITIAL_SWIPE_TRACKER, trackSwipe, type SwipeTracker } from "./sidebarSpaces.logic";

/** True when something between the event target and the sidebar can itself scroll sideways. */
function insideHorizontalScroller(target: EventTarget | null, container: HTMLElement): boolean {
  let node = target instanceof Element ? target : null;
  while (node && node !== container) {
    if (node instanceof HTMLElement && node.scrollWidth > node.clientWidth + 1) {
      const overflowX = getComputedStyle(node).overflowX;
      if (overflowX === "auto" || overflowX === "scroll") return true;
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Two-finger horizontal trackpad swipes over the sidebar, plus Ctrl+Alt+←/→ and
 * Ctrl+Alt+0–9 anywhere. Chromium has no swipe event for pages, so swipes are read from
 * wheel deltaX. Listeners are passive: vertical scrolling and inner horizontal scrollers
 * keep working, and nothing is blocked.
 */
export function useSpaceSwitchGestures(input: {
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly swipeEnabled: boolean;
  readonly onStep: (direction: -1 | 1) => void;
  readonly onPick: (index: number) => void;
}) {
  const onStep = useStableCallback(input.onStep);
  const onPick = useStableCallback(input.onPick);
  const { containerRef, swipeEnabled } = input;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps a passive wheel listener on the sidebar DOM node while swipes are on
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !swipeEnabled) return;
    let tracker: SwipeTracker = INITIAL_SWIPE_TRACKER;
    const onWheel = (event: WheelEvent) => {
      // Pinch zoom arrives as ctrl+wheel; shift+wheel is a mouse's sideways scroll.
      if (event.ctrlKey || event.shiftKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return;
      if (insideHorizontalScroller(event.target, container)) return;
      const result = trackSwipe(tracker, {
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        timeStamp: event.timeStamp,
      });
      tracker = result.tracker;
      if (result.move !== 0) onStep(result.move);
    };
    container.addEventListener("wheel", onWheel, { passive: true });
    return () => container.removeEventListener("wheel", onWheel);
  }, [containerRef, swipeEnabled, onStep]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps a window keydown listener for the Space shortcuts while mounted
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !event.ctrlKey || !event.altKey || event.metaKey) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        onStep(event.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      // Alt changes event.key on macOS; the physical digit row is stable.
      const digit = /^Digit([0-9])$/.exec(event.code)?.[1];
      if (digit !== undefined) {
        event.preventDefault();
        onPick(Number(digit));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onStep, onPick]);
}
