// Fork-only feature: English copy kept here so the fork never edits upstream's generated locale
// catalogs, which change in almost every release.

import { MAX_SPLIT_PANES } from "./splitPanes.logic";

export const SPLIT_COPY = {
  thread: "Thread",
  focusPane: "Focus this pane",
  expandPane: "Expand pane",
  backToGrid: "Back to grid",
  closeOthers: "Close other panes",
  closePane: "Close pane",
  resizePanes: "Resize panes",
  splitPane: {
    left: "Split left",
    right: "Split right",
    top: "Split up",
    bottom: "Split down",
  },
  newColumn: "New column",
  newRow: "New row",
  showHere: "Show here",
  showHereNoRoom: "No room to split here: show instead",
  hiddenByFilter: "Hidden by the current filter.",
  hostUnreachable: "This thread's host is not connected to this app.",
  hostReconnecting: "Connecting to this thread’s host…",
  loadFailed: "Could not load this thread.",
  runFromFocusedPane:
    "Commands run in the focused pane's terminal. Focus this pane, then run it again.",
  noRoom: `No room for another pane. A split shows at most ${MAX_SPLIT_PANES}, and each needs some space.`,
  /** Says how many dropped threads were not added, and why. */
  droppedPartial: (dropped: number, added: number) =>
    `Opened ${added} of ${dropped} threads. A split shows at most ${MAX_SPLIT_PANES} panes.`,
  showHereTakesOne: (count: number) =>
    `Only the first of ${count} threads was shown here; a pane shows one thread.`,
} as const;
