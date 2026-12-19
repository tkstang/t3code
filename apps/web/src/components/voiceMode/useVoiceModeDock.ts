// Custom (tkstang/voice): docks the voice panel under a thread's side panel when one shows.
// See fork/features/voice.md.
import { type CSSProperties, useEffect, useState } from "react";

import { observeResize } from "~/lib/observeResize";

const SIDE_PANEL = '[data-thread-details-panel="inline"]';
const GAP_PX = 12;
const EDGE_PX = 16;
/** Below this much room under the side panel, the panel floats bottom-right instead. */
const MIN_ROOM_PX = 200;

function dockStyle(view: Window): CSSProperties | null {
  // With split panes, the rightmost side panel is the one at the window's edge.
  const rects = [...view.document.querySelectorAll<HTMLElement>(SIDE_PANEL)]
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .toSorted((a, b) => b.right - a.right);
  const rect = rects[0];
  if (rect === undefined) return null;
  const top = rect.bottom + GAP_PX;
  const room = view.innerHeight - top - EDGE_PX;
  if (room < MIN_ROOM_PX) return null;
  return {
    top,
    right: view.innerWidth - rect.right,
    bottom: "auto",
    width: rect.width,
    maxHeight: room,
  };
}

/** Where the panel sits while it is open: under the side panel, or null for bottom-right. */
export function useVoiceModeDock(view: Window, open: boolean): CSSProperties | null {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the side panel's DOM position, which no React state here owns
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    let last = "";
    const measure = () => {
      frame = 0;
      const next = dockStyle(view);
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      setStyle(next);
    };
    const schedule = () => {
      if (frame === 0) frame = view.requestAnimationFrame(measure);
    };
    schedule();
    // Side panels open, close and resize with layout changes; a frame's batch is checked once.
    const mutations = new MutationObserver(schedule);
    mutations.observe(view.document.body, { childList: true, subtree: true });
    const stopResizes = observeResize(view.document.body, schedule);
    view.addEventListener("resize", schedule);
    return () => {
      if (frame !== 0) view.cancelAnimationFrame(frame);
      mutations.disconnect();
      stopResizes();
      view.removeEventListener("resize", schedule);
    };
  }, [open, view]);
  return open ? style : null;
}
