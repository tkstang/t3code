import { useEffect, type RefObject } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import { INITIAL_SWIPE_TRACKER, trackSwipe, type SwipeTracker } from "./sidebarSpaces.logic";

/**
 * Ctrl+Alt+←/→ and Ctrl+Alt+0–9 only: Shift, Meta and key repeats are left to whoever else
 * handles them. Alt changes event.key on macOS, so digits match the physical key. AltGr
 * (which Windows reports as Ctrl+Alt) types characters, and IME composition owns its keys.
 */
export function resolveSpaceShortcut(
  event: Pick<
    KeyboardEvent,
    | "defaultPrevented"
    | "ctrlKey"
    | "altKey"
    | "metaKey"
    | "shiftKey"
    | "repeat"
    | "key"
    | "code"
    | "isComposing"
    | "keyCode"
    | "getModifierState"
  >,
): { kind: "step"; direction: -1 | 1 } | { kind: "pick"; index: number } | null {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState("AltGraph")) return null;
  if (event.defaultPrevented || event.repeat) return null;
  if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey) return null;
  if (event.code === "ArrowLeft" || event.key === "ArrowLeft")
    return { kind: "step", direction: -1 };
  if (event.code === "ArrowRight" || event.key === "ArrowRight")
    return { kind: "step", direction: 1 };
  const digit = /^Digit([0-9])$/.exec(event.code)?.[1];
  return digit === undefined ? null : { kind: "pick", index: Number(digit) };
}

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
  /** Returns whether a Space was selected, so only a shortcut that acts is consumed. */
  readonly onStep: (direction: -1 | 1) => boolean;
  readonly onPick: (index: number) => boolean;
}) {
  const onStep = useStableCallback(input.onStep);
  const onPick = useStableCallback(input.onPick);
  const { containerRef, swipeEnabled } = input;

  // The fixed header (including the Space pills) is a sibling of the scrollable thread list.
  // Mark their shared root so the window's capture-phase history listener yields from the start.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scopes wheel and desktop gesture listeners to the mounted sidebar
  useEffect(() => {
    const content = containerRef.current;
    const container = content?.closest<HTMLElement>("[data-app-sidebar]") ?? content;
    if (!container || !swipeEnabled) return;
    container.setAttribute("data-space-swipes", "");
    let tracker: SwipeTracker = INITIAL_SWIPE_TRACKER;
    const unsubscribe = window.desktopBridge?.onTrackpadScrollEnd?.(() => {
      tracker = INITIAL_SWIPE_TRACKER;
    });
    const onWheel = (event: WheelEvent) => {
      // Pinch zoom arrives as ctrl+wheel; shift+wheel is a mouse's sideways scroll.
      if (event.ctrlKey || event.shiftKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return;
      if (event.deltaX === 0 && event.deltaY === 0) return;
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
    return () => {
      unsubscribe?.();
      container.removeAttribute("data-space-swipes");
      container.removeEventListener("wheel", onWheel);
    };
  }, [containerRef, swipeEnabled, onStep]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps a window keydown listener for the Space shortcuts while mounted
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveSpaceShortcut(event);
      if (action === null) return;
      const acted = action.kind === "step" ? onStep(action.direction) : onPick(action.index);
      if (acted) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onStep, onPick]);
}
