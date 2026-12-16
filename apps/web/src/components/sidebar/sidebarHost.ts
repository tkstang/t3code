// Custom (tkstang/space-window): what lets a second Sidebar run in a Space window. See
// fork/features/space-window.md.
import type { ScopedThreadRef } from "@t3tools/contracts";
import { createContext, use } from "react";

import type { ThreadRouteTarget } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";

import type { SidebarSpaceSelection } from "./spaces/sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./spaces/sidebarSpacesStore";

export interface SidebarHost {
  /** The thread the window shows, which the sidebar marks open in place of the route's. */
  readonly openThreadRef: ScopedThreadRef | null;
  /** The open thread for continuations that outlive a render. */
  readonly readOpenThreadRef: () => ScopedThreadRef | null;
  /** Null leaves the window's chat empty. */
  readonly openThread: (threadRef: ScopedThreadRef | null) => void;
  /** The one Space the sidebar lists, in place of the stored selection and project filter. */
  readonly fixedSpace: {
    readonly name: string;
    readonly selection: SidebarSpaceSelection;
    readonly scopeKeys: ReadonlyArray<string>;
  } | null;
}

/** Null, the default, is the main window's sidebar: it follows the route and the stored Space. */
export const SidebarHostContext = createContext<SidebarHost | null>(null);

export const useSidebarHost = (): SidebarHost | null => use(SidebarHostContext);

export function hostedRouteTarget(host: SidebarHost): ThreadRouteTarget | null {
  return host.openThreadRef === null ? null : { kind: "server", threadRef: host.openThreadRef };
}

/**
 * The Space selection, project filter keys and narrowing the sidebar lists from: the host's fixed
 * Space, never narrowed, or else the stored ones.
 */
export function useSidebarSpaceScope() {
  const fixedSpace = useSidebarHost()?.fixedSpace ?? null;
  const selection = useSidebarSpacesStore((state) => state.selection);
  const narrowing = useSidebarSpacesStore((state) => state.narrowing);
  const persistedScopeKeys = useUiStateStore((state) => state.sidebarProjectScopeKeys);
  if (fixedSpace !== null) {
    return {
      selection: fixedSpace.selection,
      persistedScopeKeys: fixedSpace.scopeKeys,
      narrowing: null,
    };
  }
  return { selection, persistedScopeKeys, narrowing };
}
