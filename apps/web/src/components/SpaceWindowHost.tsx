/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
// Custom (tkstang/space-window): draws each Space window. See fork/features/space-window.md.
import { useAtomValue } from "@effect/atom-react";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { type NavigateOptions, RouterContextProvider, useRouter } from "@tanstack/react-router";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ComposerHandleContext } from "../composerHandleContext";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { OwnerWindowContext } from "../lib/ownerWindow";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { usePanelAnimationSettings } from "../panelAnimations";
import type { AppRouter } from "../router";
import {
  closeAllSpaceWindows,
  closeSpaceWindow,
  setSpaceWindowThread,
  type SpaceWindow,
  useSpaceWindowStore,
} from "../spaceWindowStore";
import { useQuietThreadShell } from "../state/entities";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells, useEnvironmentThread } from "../state/threads";
import { revealThreadPopout, useThreadPopout } from "../threadPopoutStore";
import {
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRef,
  resolveThreadRouteRenderState,
} from "../threadRoutes";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { ConfirmDialogHost } from "./ConfirmDialogHost";
import ThreadSidebar from "./Sidebar";
import type { SidebarRouteReveal } from "./sidebar/routeReveal";
import { type SidebarHost, SidebarHostContext } from "./sidebar/sidebarHost";
import { resolveFixedSpaceScope } from "./sidebar/spaces/sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./sidebar/spaces/sidebarSpacesStore";
import { PoppedOutThreadState, startPopoutWindow } from "./ThreadPopoutHost";
import { Empty, EmptyHeader, EmptyTitle } from "./ui/empty";
import { PortalContainerContext } from "./ui/portal-container";
import { SharedTooltipProvider } from "./ui/shared-tooltip";
import { Sidebar, SidebarProvider } from "./ui/sidebar";

/**
 * The router as a Space window uses it. A thread opens in this window, or in its own pop-out if it
 * has one; any other place is the main window's, which comes to the front.
 */
function createSpaceWindowRouter(router: AppRouter, spaceId: string): AppRouter {
  const navigate = (options: NavigateOptions) => {
    const location = router.buildLocation(options);
    const threadRef = resolveThreadRouteRef(router.matchRoutes(location).at(-1)?.params ?? {});
    if (threadRef !== null) {
      if (!revealThreadPopout(threadRef)) setSpaceWindowThread(spaceId, threadRef);
      return Promise.resolve();
    }
    void window.desktopBridge?.revealWindow();
    return router.navigate(options);
  };
  return Object.create(router, { navigate: { value: navigate } });
}

const SPACE_WINDOW_SIDEBAR_WIDTH = "18rem";

function SpaceWindowView({ entry }: { readonly entry: SpaceWindow }) {
  const { spaceId, ChatView } = entry;
  const router = useRouter();
  const [spaceRouter] = useState(() => createSpaceWindowRouter(router, spaceId));
  const [routeReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));
  const composerRef = useRef<ChatComposerHandle | null>(null);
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the window's key scopes and area focus, and stops them when it closes
  useEffect(() => startPopoutWindow(entry.window), [entry.window]);

  const openThreadRef = useSpaceWindowStore((state) => state.openThreads[spaceId] ?? null);
  // As a thread pop-out does, leave a thread that was deleted, archived or hidden.
  const shell = useQuietThreadShell(openThreadRef);
  const shellStatus = useEnvironmentShellStatus(openThreadRef?.environmentId ?? null);
  const unlistedDetail = useEnvironmentThread(
    openThreadRef !== null && shell === null ? openThreadRef.environmentId : null,
    openThreadRef !== null && shell === null ? openThreadRef.threadId : null,
  );
  const hiddenThreadKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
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

  if (fixed === null) return null;
  const host: SidebarHost = {
    openThreadRef: shownThreadRef,
    readOpenThreadRef: () => useSpaceWindowStore.getState().openThreads[spaceId] ?? null,
    openThread: (threadRef) => setSpaceWindowThread(spaceId, threadRef),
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
                    className="h-dvh! min-h-0! w-auto! flex-none"
                    style={{ "--sidebar-width": SPACE_WINDOW_SIDEBAR_WIDTH } as CSSProperties}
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
                  </SidebarProvider>
                </SidebarHostContext>
                <div className="flex min-w-0 flex-1 flex-col border-l border-border">
                  {shownThreadRef === null ? (
                    <Empty className="flex-1">
                      <EmptyHeader>
                        <EmptyTitle>{`Pick a thread`}</EmptyTitle>
                      </EmptyHeader>
                    </Empty>
                  ) : poppedOut ? (
                    <PoppedOutThreadState threadRef={shownThreadRef} />
                  ) : (
                    <ChatView
                      environmentId={shownThreadRef.environmentId}
                      threadId={shownThreadRef.threadId}
                      routeKind="server"
                    />
                  )}
                </div>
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
