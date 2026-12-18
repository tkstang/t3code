// Custom (tkstang/space-window): what lets a second Sidebar run in a Space window. See
// fork/features/space-window.md.
import type { ScopedThreadRef } from "@t3tools/contracts";
import { createContext, use } from "react";

import type { ThreadRouteTarget } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";

import { resolveScopedNewThreadProjectRef } from "../Sidebar.logic";

import type { SidebarSpaceSelection } from "./spaces/sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./spaces/sidebarSpacesStore";

export interface SidebarHost {
  /** The thread or draft the window shows, which the sidebar marks open in place of the route's. */
  readonly openTarget: ThreadRouteTarget | null;
  /** The open thread for continuations that outlive a render. */
  readonly readOpenThreadRef: () => ScopedThreadRef | null;
  /** Null leaves the window's chat empty. */
  readonly open: (target: ThreadRouteTarget | null) => void;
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

/**
 * The project a Space window's New thread starts in: the open thread's, when the Space lists it,
 * or else the Space's first project. Never a picker, which is the main window's.
 */
export function resolveSpaceWindowNewThreadProjectRef<
  TRef extends { readonly environmentId: string; readonly projectId: string },
>(
  groups: ReadonlyArray<{
    readonly environmentId: string;
    readonly id: string;
    readonly memberProjectRefs: readonly TRef[];
  }>,
  viewed: { readonly environmentId: string; readonly projectId: string } | null,
): TRef | null {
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
