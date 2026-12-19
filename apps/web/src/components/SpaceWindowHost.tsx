/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
// Custom (tkstang/space-window): draws each Space window. See fork/features/space-window.md.
import { useAtomValue } from "@effect/atom-react";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { type NavigateOptions, RouterContextProvider, useRouter } from "@tanstack/react-router";
import { Schema } from "effect";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ComposerHandleContext } from "../composerHandleContext";
import {
  getLocalStorageItem,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "../hooks/useLocalStorage";
import { createNewThreadHandler } from "../hooks/useHandleNewThread";
import { useResizeDrag } from "../hooks/useResizeDrag";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { useStableCallback } from "../hooks/useStableCallback";
import { OwnerWindowContext } from "../lib/ownerWindow";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { usePanelAnimationSettings } from "../panelAnimations";
import type { AppRouter } from "../router";
import { registerCommands } from "../shortcuts/dispatcher";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { resolveTargetThreadRef, useSpaceWindowDraft } from "../popoutSurface";
import {
  closeAllSpaceWindows,
  closeSpaceWindow,
  registerSpaceWindowRouter,
  setSpaceWindowTarget,
  type SpaceWindow,
  useSpaceWindowStore,
} from "../spaceWindowStore";
import { useQuietThreadShell } from "../state/entities";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells, useEnvironmentThread } from "../state/threads";
import { revealThreadPopout, useThreadPopout } from "../threadPopoutStore";
import { useComposerDraftStore } from "../composerDraftStore";
import {
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRenderState,
  resolveThreadRouteTarget,
} from "../threadRoutes";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { ConfirmDialogHost } from "./ConfirmDialogHost";
import ThreadSidebar from "./Sidebar";
import { resolveScopedNewThreadProjectRef } from "./Sidebar.logic";
import type { SidebarRouteReveal } from "./sidebar/routeReveal";
import { type SidebarHost, SidebarHostContext } from "./sidebar/sidebarHost";
import { resolveFixedSpaceScope } from "./sidebar/spaces/sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./sidebar/spaces/sidebarSpacesStore";
import { PoppedOutThreadState, startPopoutWindow } from "./ThreadPopoutHost";
import { Empty, EmptyHeader, EmptyTitle } from "./ui/empty";
import { PortalContainerContext } from "./ui/portal-container";
import { SharedTooltipProvider } from "./ui/shared-tooltip";
import { Sidebar, SidebarProvider } from "./ui/sidebar";
import { VoiceModePanel } from "./voiceMode/VoiceModePanel";

/**
 * The router as a Space window uses it. A thread opens in this window, or in its own pop-out if it
 * has one, and so does a draft; any other place is the main window's, which comes to the front.
 */
function createSpaceWindowRouter(router: AppRouter, spaceId: string): AppRouter {
  const navigate = (options: NavigateOptions) => {
    const location = router.buildLocation(options);
    const target = resolveThreadRouteTarget(router.matchRoutes(location).at(-1)?.params ?? {});
    if (target !== null) {
      if (target.kind === "draft" || !revealThreadPopout(target.threadRef)) {
        setSpaceWindowTarget(spaceId, target);
      }
      return Promise.resolve();
    }
    void window.desktopBridge?.revealWindow();
    return router.navigate(options);
  };
  const spaceRouter: AppRouter = Object.create(router, { navigate: { value: navigate } });
  registerSpaceWindowRouter(spaceRouter, spaceId);
  return spaceRouter;
}

/**
 * The project New thread starts in: the open thread's, when the Space lists it, or else the
 * Space's first. Never the picker, which is the main window's.
 */
function resolveNewThreadProjectRef(
  groups: ReadonlyArray<SidebarProjectSnapshot>,
  viewed: { readonly environmentId: string; readonly projectId: string } | null,
): ScopedProjectRef | null {
  const viewedGroup =
    viewed === null
      ? undefined
      : groups.find((group) =>
          group.memberProjectRefs.some(
            (ref) =>
              ref.environmentId === viewed.environmentId && ref.projectId === viewed.projectId,
          ),
        );
  const group = viewedGroup ?? groups[0];
  if (group === undefined) return null;
  return resolveScopedNewThreadProjectRef({
    shiftKey: false,
    scopedProjectGroups: [group],
    viewed,
  });
}

// Shared by every Space window; the main window's width is its own.
const SPACE_WINDOW_SIDEBAR_WIDTH_KEY = "t3code:custom:space-window-sidebar-width:v1";
const SPACE_WINDOW_SIDEBAR_DEFAULT_WIDTH = 18 * 16;
const SPACE_WINDOW_SIDEBAR_MIN_WIDTH = 13 * 16;
const SPACE_WINDOW_CHAT_MIN_WIDTH = 22 * 16;

function readSpaceWindowSidebarWidth(): number {
  try {
    const stored = getLocalStorageItem(SPACE_WINDOW_SIDEBAR_WIDTH_KEY, Schema.Finite);
    return stored === null
      ? SPACE_WINDOW_SIDEBAR_DEFAULT_WIDTH
      : Math.max(SPACE_WINDOW_SIDEBAR_MIN_WIDTH, stored);
  } catch {
    return SPACE_WINDOW_SIDEBAR_DEFAULT_WIDTH;
  }
}

/**
 * Upstream's rail resizes only a collapsible sidebar, and this one is fixed, so it gets its own
 * handle. The width is written to the wrapper while dragging and committed on release.
 */
function SpaceWindowSidebarResizeHandle(props: {
  readonly window: Window;
  readonly onCommit: (width: number) => void;
  readonly onReset: () => void;
}) {
  const resize = useResizeDrag<HTMLDivElement>((event) => {
    const wrapper = event.currentTarget.closest<HTMLElement>("[data-slot='sidebar-wrapper']");
    if (!wrapper) return null;
    const startWidth = wrapper.getBoundingClientRect().width;
    const setWidth = (width: number) => wrapper.style.setProperty("--sidebar-width", `${width}px`);
    return {
      width: startWidth,
      edge: "right",
      bounds: {
        min: SPACE_WINDOW_SIDEBAR_MIN_WIDTH,
        max: Math.max(
          SPACE_WINDOW_SIDEBAR_MIN_WIDTH,
          props.window.innerWidth - SPACE_WINDOW_CHAT_MIN_WIDTH,
        ),
      },
      resize(width) {
        setWidth(width);
        return width;
      },
      finish(width, moved) {
        if (moved) props.onCommit(width);
      },
      cleanup(committed) {
        if (!committed) setWidth(startWidth);
      },
    };
  });
  // Created once, as the sidebar rail does: a new ref callback would end a live drag.
  const [handleRef] = useState(() => {
    const { ref: dragRef } = resize;
    return dragRef;
  });
  return (
    <div
      ref={handleRef}
      onPointerDown={resize.onPointerDown}
      onPointerMove={resize.onPointerMove}
      onPointerUp={resize.onPointerUp}
      onPointerCancel={resize.onPointerCancel}
      onLostPointerCapture={resize.onLostPointerCapture}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      onDoubleClick={props.onReset}
      className="absolute inset-y-0 right-0 z-20 w-3 translate-x-1/2 cursor-col-resize touch-none after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] hover:after:bg-sidebar-border"
    />
  );
}

function SpaceWindowView({ entry }: { readonly entry: SpaceWindow }) {
  const { spaceId, ChatView } = entry;
  const router = useRouter();
  const [spaceRouter] = useState(() => createSpaceWindowRouter(router, spaceId));
  const [routeReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));
  const composerRef = useRef<ChatComposerHandle | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(readSpaceWindowSidebarWidth);
  const panelAnimations = usePanelAnimationSettings();

  // The Space's scope keys are recomputed on every render, so they follow its members.
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  const projectGroups = useSidebarProjectGroups({ environmentNicknames: true });
  const fixed = resolveFixedSpaceScope(
    spaceId,
    spaces,
    pickableProjectGroups(projectGroups).map((group) => group.projectKey),
  );
  const spaceDeleted = fixed === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the native window once its Space is deleted
  useEffect(() => {
    if (spaceDeleted) closeSpaceWindow(spaceId);
  }, [spaceDeleted, spaceId]);

  const openTarget = useSpaceWindowStore((state) => state.openTargets[spaceId] ?? null);
  const draftId = openTarget?.kind === "draft" ? openTarget.draftId : null;
  const draft = useSpaceWindowDraft(draftId);
  const hiddenThreadKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  // As the main window's draft route does, never mount a draft whose thread is live and hidden.
  const shownDraft =
    draft.session !== null &&
    !hiddenThreadKeys.has(
      threadKey({ environmentId: draft.session.environmentId, threadId: draft.session.threadId }),
    )
      ? draft.session
      : null;
  // A sent draft is its thread now; it stays this window's open item until another replaces it.
  const openThreadRef =
    draft.session === null ? resolveTargetThreadRef(openTarget, null, draft.redirect) : null;
  // As a thread pop-out does, leave a thread that was deleted, archived or hidden.
  const shell = useQuietThreadShell(openThreadRef);
  const shellStatus = useEnvironmentShellStatus(openThreadRef?.environmentId ?? null);
  const unlistedDetail = useEnvironmentThread(
    openThreadRef !== null && shell === null ? openThreadRef.environmentId : null,
    openThreadRef !== null && shell === null ? openThreadRef.threadId : null,
  );
  const threadGone =
    openThreadRef !== null &&
    (hiddenThreadKeys.has(threadKey(openThreadRef)) ||
      resolveThreadRouteRenderState({
        bootstrapComplete: isThreadRouteSnapshotAuthoritative(shellStatus),
        serverThreadExists: shell !== null,
        serverThreadDeleted: shell?.deletedAt != null,
        unlistedThreadDetail: unlistedDetail,
        draftThreadExists: false,
      }) === "missing");
  const shownThreadRef = threadGone ? null : openThreadRef;
  const poppedOut = useThreadPopout(shownThreadRef) !== undefined;

  const [handleNewThread] = useState(() => createNewThreadHandler(spaceRouter));
  const startNewThread = useStableCallback(() => {
    if (fixed === null) return;
    const groups = pickableProjectGroups(projectGroups).filter((group) =>
      fixed.scopeKeys.includes(group.projectKey),
    );
    const projectRef = resolveNewThreadProjectRef(groups, draft.session ?? shell);
    if (projectRef !== null) void handleNewThread(projectRef);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the window's key scopes and area focus, and stops them when it closes
  useEffect(() => {
    const stopWindow = startPopoutWindow(entry.window);
    // Registered after the pop-out's scope, which sends these keys to the main window: newest wins.
    const newThread = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      startNewThread();
    };
    const stopNewThread = registerCommands(
      { "chat.new": newThread, "chat.newLocal": newThread },
      { view: entry.window },
    );
    return () => {
      stopNewThread();
      stopWindow();
    };
  }, [entry.window, startNewThread]);

  if (fixed === null) return null;
  const host: SidebarHost = {
    openTarget: shownDraft !== null || shownThreadRef !== null ? openTarget : null,
    readOpenThreadRef: () => {
      const target = useSpaceWindowStore.getState().openTargets[spaceId] ?? null;
      if (target?.kind !== "draft") return resolveTargetThreadRef(target, null, null);
      const drafts = useComposerDraftStore.getState();
      return resolveTargetThreadRef(
        target,
        drafts.getDraftSession(target.draftId),
        drafts.getPromotedDraftRedirect(target.draftId),
      );
    },
    open: (target) => {
      // A sent draft's own row leaves it be, so its chat keeps the key it was drawn with.
      const current = useSpaceWindowStore.getState().openTargets[spaceId];
      const shown = host.readOpenThreadRef();
      if (
        target?.kind === "server" &&
        current?.kind === "draft" &&
        shown !== null &&
        threadKey(shown) === threadKey(target.threadRef)
      ) {
        return;
      }
      setSpaceWindowTarget(spaceId, target);
    },
    newThread: startNewThread,
    fixedSpace: { name: fixed.space.name, selection: fixed.selection, scopeKeys: fixed.scopeKeys },
  };

  return createPortal(
    <div
      className="flex h-dvh min-h-0 bg-background text-foreground"
      data-panel-animations={panelAnimations.active ? "true" : "false"}
      style={{ "--panel-animation-duration": `${panelAnimations.durationMs}ms` } as CSSProperties}
    >
      {/* React moves a title to the head of the document it is drawn in: the native window's name. */}
      <title>{fixed.space.name}</title>
      <RouterContextProvider router={spaceRouter}>
        <OwnerWindowContext value={entry.window}>
          <PortalContainerContext value={entry.popups}>
            <ConfirmDialogHost />
            <SharedTooltipProvider>
              <ComposerHandleContext value={composerRef}>
                <SidebarHostContext value={host}>
                  {/* No storage key: this sidebar's open state is its own and not kept. */}
                  <SidebarProvider
                    className="relative h-dvh! min-h-0! w-auto! flex-none"
                    style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
                  >
                    <Sidebar
                      collapsible="none"
                      data-space-window-sidebar=""
                      {...workspaceAreaProps("sidebar", 0, `Threads`)}
                      role="navigation"
                      aria-label={`Threads in ${fixed.space.name}`}
                    >
                      <ThreadSidebar routeReveal={routeReveal} />
                    </Sidebar>
                    <SpaceWindowSidebarResizeHandle
                      window={entry.window}
                      onCommit={(width) => {
                        setSidebarWidth(width);
                        setLocalStorageItem(SPACE_WINDOW_SIDEBAR_WIDTH_KEY, width, Schema.Finite);
                      }}
                      onReset={() => {
                        removeLocalStorageItem(SPACE_WINDOW_SIDEBAR_WIDTH_KEY);
                        setSidebarWidth(SPACE_WINDOW_SIDEBAR_DEFAULT_WIDTH);
                      }}
                    />
                  </SidebarProvider>
                </SidebarHostContext>
                <div className="flex min-w-0 flex-1 flex-col border-l border-border">
                  {shownDraft !== null && draftId !== null ? (
                    <ChatView
                      key={draftId}
                      draftId={draftId}
                      environmentId={shownDraft.environmentId}
                      threadId={shownDraft.threadId}
                      routeKind="draft"
                    />
                  ) : shownThreadRef === null ? (
                    <Empty className="flex-1">
                      <EmptyHeader>
                        <EmptyTitle>{`Pick a thread`}</EmptyTitle>
                      </EmptyHeader>
                    </Empty>
                  ) : poppedOut ? (
                    <PoppedOutThreadState threadRef={shownThreadRef} />
                  ) : (
                    // A sent draft keeps its key, so its chat is not drawn again.
                    <ChatView
                      key={draftId ?? undefined}
                      environmentId={shownThreadRef.environmentId}
                      threadId={shownThreadRef.threadId}
                      routeKind="server"
                    />
                  )}
                </div>
                <VoiceModePanel />
              </ComposerHandleContext>
            </SharedTooltipProvider>
          </PortalContainerContext>
        </OwnerWindowContext>
      </RouterContextProvider>
    </div>,
    entry.root,
  );
}

/** Draws each Space window. Beside the layout, like the thread pop-outs. */
export function SpaceWindowHost() {
  const windows = useSpaceWindowStore((state) => state.windows);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the native windows when a route without the app shell, such as /connect, unmounts this host
  useEffect(() => closeAllSpaceWindows, []);
  return windows.map((entry) => <SpaceWindowView key={entry.name} entry={entry} />);
}
