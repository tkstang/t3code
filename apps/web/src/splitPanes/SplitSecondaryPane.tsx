import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useRef, type MouseEvent as ReactMouseEvent } from "react";

import ChatView from "../components/ChatView";
import { startPaletteThreadDrag } from "../components/CommandPalette.drag";
import { BackgroundThreadContext, HiddenThreadContext } from "../components/chat/backgroundThread";
import { PoppedOutThreadState } from "../components/ThreadPopoutHost";
import { toastManager } from "../components/ui/toast";
import { ComposerHandleContext } from "../composerHandleContext";
import { useDiffPanelStore } from "../diffPanelStore";
import type { SideChatParentPanel } from "../lib/sideChatPane";
import { useRightPanelStore } from "../rightPanelStore";
import { useQuietThreadShell } from "../state/entities";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import { useThreadPopout } from "../threadPopoutStore";
import { isThreadRouteSnapshotAuthoritative } from "../threadRoutes";
import { cn } from "../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { SPLIT_COPY } from "./copy";
import { usePaneLifecycle } from "./SplitLifecycle";
import { SplitPaneControls } from "./SplitPaneControls";

const COMPOSER_EDITOR = '[data-testid="composer-editor"]';
/** Controls that act on a click themselves, some of them in a popup that a focus change would close. */
const CONTROLS =
  'a, button, input, textarea, select, summary, label, audio, video, iframe, [contenteditable], [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"]';

/**
 * Whether a click in the pane should focus it: anywhere but on a control, or after selecting text,
 * which the change of focus would drop. The composer counts, but not the chips and buttons in it.
 */
function clickFocusesPane(event: ReactMouseEvent<HTMLElement>): boolean {
  const target = event.target instanceof Element ? event.target : null;
  // React also bubbles clicks from this pane's popups, which are elsewhere in the DOM.
  if (event.defaultPrevented || target === null || !event.currentTarget.contains(target)) {
    return false;
  }
  if (window.getSelection()?.isCollapsed === false) return false;
  const control = target.closest(CONTROLS);
  return control === null || control.matches(COMPOSER_EDITOR);
}

/** Where a caret is in a composer: the child index at each level down to its node, and the offset. */
export interface ComposerCaret {
  readonly path: ReadonlyArray<number>;
  readonly offset: number;
}

/** The caret that a click has just put in the pane's composer, if that is where it landed. */
function composerCaretOf(target: EventTarget): ComposerCaret | undefined {
  const editor = target instanceof Element ? target.closest(COMPOSER_EDITOR) : null;
  const selection = window.getSelection();
  let node = selection?.anchorNode ?? null;
  if (editor === null || selection === null || !editor.contains(node)) return undefined;
  const path: number[] = [];
  while (node !== null && node !== editor) {
    path.unshift([...(node.parentNode?.childNodes ?? [])].indexOf(node as ChildNode));
    node = node.parentNode;
  }
  return { path, offset: selection.anchorOffset };
}

/**
 * Puts the caret back in the composer of `pane`, the same thread's routed chat, and focuses it:
 * upstream may have focused the thread's terminal instead. Runs a frame later, after upstream.
 */
export function restoreComposerCaret(pane: HTMLElement, caret: ComposerCaret) {
  window.requestAnimationFrame(() => {
    const editor = pane.querySelector<HTMLElement>(COMPOSER_EDITOR);
    if (editor === null) return;
    editor.focus({ preventScroll: true });
    let node: Node | undefined = editor;
    for (const index of caret.path) node = node?.childNodes[index];
    if (node === undefined) return;
    const end = node instanceof Text ? node.length : node.childNodes.length;
    window.getSelection()?.collapse(node, Math.min(caret.offset, end));
  });
}

/**
 * A split pane that is not the routed one. It draws the thread the way a pop-out window does: an
 * embedded ChatView that owns its composer and keyboard while focused, with no right panel or
 * terminal of its own. Anything that needs those makes this pane the routed one (`onFocus`).
 */
export function SplitSecondaryPane(props: {
  readonly threadRef: ScopedThreadRef;
  readonly background: boolean;
  /** `caret` is where the click that asks for it landed in the composer, if it did. */
  readonly onFocus: (caret?: ComposerCaret) => void;
  readonly onRemove: () => void;
  readonly onExpand: () => void;
}) {
  const { threadRef, background, onFocus, onRemove, onExpand } = props;
  const key = scopedThreadKey(threadRef);
  const shell = useQuietThreadShell(threadRef);
  const shellStatus = useEnvironmentShellStatus(threadRef.environmentId);
  const hidden = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom).has(
    threadKey(threadRef),
  );
  // Archived, deleted and moved threads are handled by the split's lifecycle reconciler, which
  // updates the saved split in the same commit. A thread hidden by a view filter only hides here:
  // filters change often, and the saved split should survive them.
  const { renderState, verdict } = usePaneLifecycle(threadRef);
  const hostUnavailable =
    renderState === "unreachable"
      ? SPLIT_COPY.hostUnreachable
      : renderState === "failed"
        ? SPLIT_COPY.loadFailed
        : shell === null && !isThreadRouteSnapshotAuthoritative(shellStatus)
          ? SPLIT_COPY.hostReconnecting
          : null;

  // A diff, file, PR or preview opened from this pane lands in its thread's right panel, which only
  // the routed pane draws, so the pane takes the route.
  const panelOpen = useRightPanelStore((state) => state.byThreadKey[key]?.isOpen === true);
  const panelActions = useRightPanelStore((state) => state.userActionRevisionByThreadKey[key] ?? 0);
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  // Pop-outs own their panel. Consume those actions even while this slot is a placeholder.
  const previous = useRef({ panelActions, poppedOut });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus only for a new panel action inside the secondary pane
  useEffect(() => {
    const last = previous.current;
    previous.current = { panelActions, poppedOut };
    if (panelOpen && !poppedOut && !last.poppedOut && panelActions !== last.panelActions) onFocus();
  }, [onFocus, panelActions, panelOpen, poppedOut]);

  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: (target) => {
      useDiffPanelStore.getState().selectToolCall(threadRef, target);
      useRightPanelStore.getState().open(threadRef, "diff");
      onFocus();
    },
    // The terminal drawer belongs to the routed pane, and the routed ChatView offers no way to hand
    // it a command, so a code block run here does nothing but say so, and offers to focus the pane.
    runShellCommand: () => {
      toastManager.add({
        type: "info",
        title: SPLIT_COPY.runFromFocusedPane,
        actionProps: { children: SPLIT_COPY.focusPane, onClick: () => onFocus() },
      });
    },
  };

  if (verdict !== null) return null;
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-split-pane={key}
      onClick={(event) => {
        if (clickFocusesPane(event)) onFocus(composerCaretOf(event.target));
      }}
    >
      <div
        className={cn(
          "drag-region flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 border-b border-border pr-1 pl-3",
          COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        )}
      >
        <button
          type="button"
          className="min-w-0 flex-1 touch-none truncate text-left text-sm font-medium text-muted-foreground hover:text-foreground [-webkit-app-region:no-drag]"
          onClick={() => onFocus()}
          // The same drag as a sidebar thread's, so the split's drop layer moves this pane.
          onPointerDown={(event) => {
            startPaletteThreadDrag(event.nativeEvent, threadRef, shell?.title ?? SPLIT_COPY.thread);
          }}
        >
          {shell?.title ?? SPLIT_COPY.thread}
        </button>
        <SplitPaneControls onExpand={onExpand} onClose={onRemove} />
      </div>
      {hidden ? (
        <p className="p-3 text-xs text-muted-foreground">{SPLIT_COPY.hiddenByFilter}</p>
      ) : hostUnavailable !== null ? (
        <p className="p-3 text-xs text-muted-foreground" data-split-pane-unavailable>
          {hostUnavailable}
        </p>
      ) : poppedOut ? (
        <PoppedOutThreadState threadRef={threadRef} />
      ) : (
        // The attribute is how the shortcut layer knows the keyboard is meant for this chat.
        <div data-side-chat-pane={threadRef.threadId} className="flex min-h-0 flex-1 flex-col">
          <BackgroundThreadContext value>
            <HiddenThreadContext value={background}>
              <ComposerHandleContext value={null}>
                <ChatView
                  environmentId={threadRef.environmentId}
                  threadId={threadRef.threadId}
                  routeKind="server"
                  embedded={panel}
                />
              </ComposerHandleContext>
            </HiddenThreadContext>
          </BackgroundThreadContext>
        </div>
      )}
    </div>
  );
}
