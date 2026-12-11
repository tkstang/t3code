// Fork-only feature: English copy kept here so the fork never edits upstream's generated locale
// catalogs, which change in almost every release.

import { MAX_SPLIT_PANES } from "./splitPanes.logic";

export const SPLIT_COPY = {
  thread: "Thread",
  focusPane: "Focus this pane",
  unsplit: "Unsplit",
  removeFromSplit: "Remove from split",
  resizePanes: "Resize panes",
  dropLeft: "Open on the left",
  dropRight: "Open on the right",
  showHere: "Show here",
  hiddenByFilter: "Hidden by the current filter.",
  hostUnreachable: "This thread's host is not connected to this app.",
  hostReconnecting: "Connecting to this thread’s host…",
  loadFailed: "Could not load this thread.",
  runFromFocusedPane:
    "Commands run in the focused pane's terminal. Focus this pane, then run it again.",
  splitFull: `A split shows at most ${MAX_SPLIT_PANES} panes.`,
  /** Says how many dropped threads were not added, and why. */
  droppedPartial: (dropped: number, added: number) =>
    `Added ${added} of ${dropped} threads. A split shows at most ${MAX_SPLIT_PANES} panes, and threads already in it are skipped.`,
  showHereTakesOne: (count: number) =>
    `Only the first of ${count} threads was shown here; a pane shows one thread.`,
} as const;
