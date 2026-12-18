// Custom (tkstang/space-window): the other windows this page draws into, thread pop-outs and Space
// windows alike, for the app-wide surfaces (menus, dialogs, toasts, clipboard) that pick a window.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { type DraftId, type DraftThreadState, useComposerDraftStore } from "./composerDraftStore";
import {
  focusedSpaceWindow,
  type SpaceWindow,
  useSpaceWindowStore,
  workingSpaceWindow,
} from "./spaceWindowStore";
import {
  focusedThreadPopout,
  type ThreadPopout,
  useThreadPopoutStore,
  useWorkingThreadPopout,
} from "./threadPopoutStore";
import type { ThreadRouteTarget } from "./threadRoutes";

export type PopoutSurface = ThreadPopout | SpaceWindow;

/** The pop-out or Space window that has the keyboard, if one does. */
export function focusedPopoutSurface(): PopoutSurface | undefined {
  return focusedThreadPopout() ?? focusedSpaceWindow();
}

/** The pop-out or Space window the user last worked in; undefined for the main window. */
export function workingPopoutSurface(): PopoutSurface | undefined {
  const { popouts, workingKey } = useThreadPopoutStore.getState();
  return popouts.find((popout) => popout.key === workingKey) ?? workingSpaceWindow();
}

export function useWorkingPopoutSurface(): PopoutSurface | undefined {
  const popout = useWorkingThreadPopout();
  const spaceWindow = useSpaceWindowStore((state) =>
    state.windows.find((entry) => entry.spaceId === state.workingSpaceId),
  );
  return popout ?? spaceWindow;
}

/** A draft's thread is the draft's own until it is sent, then the thread it became. */
export function resolveTargetThreadRef(
  target: ThreadRouteTarget | null,
  draftSession: DraftThreadState | null,
  draftRedirect: ScopedThreadRef | null,
): ScopedThreadRef | null {
  if (target === null) return null;
  if (target.kind === "server") return target.threadRef;
  return draftSession === null
    ? draftRedirect
    : scopeThreadRef(draftSession.environmentId, draftSession.threadId);
}

/** The draft a Space window shows, and what it became once sent. */
export function useSpaceWindowDraft(draftId: DraftId | null) {
  const session = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const redirect = useComposerDraftStore((store) =>
    draftId === null ? null : store.getPromotedDraftRedirect(draftId),
  );
  return { session, redirect };
}

/**
 * The thread the surface shows: a pop-out's own, a Space window's open thread (null while it shows
 * none), or `routeThreadRef` for the main window.
 */
export function useSurfaceThreadRef(
  surface: PopoutSurface | undefined,
  routeThreadRef: ScopedThreadRef | null,
): ScopedThreadRef | null {
  const spaceId = surface !== undefined && "spaceId" in surface ? surface.spaceId : null;
  const spaceTarget = useSpaceWindowStore((state) =>
    spaceId === null ? null : (state.openTargets[spaceId] ?? null),
  );
  const spaceDraft = useSpaceWindowDraft(
    spaceTarget?.kind === "draft" ? spaceTarget.draftId : null,
  );
  if (surface === undefined) return routeThreadRef;
  return "threadRef" in surface
    ? surface.threadRef
    : resolveTargetThreadRef(spaceTarget, spaceDraft.session, spaceDraft.redirect);
}

export function isPopoutSurfaceOpen(surface: PopoutSurface): boolean {
  return (
    useThreadPopoutStore.getState().popouts.some((popout) => popout === surface) ||
    useSpaceWindowStore.getState().windows.some((entry) => entry === surface)
  );
}

/** Whether `surface` was a window that has since closed; false for the main window. */
export function usePopoutSurfaceClosed(surface: PopoutSurface | undefined): boolean {
  const popoutOpen = useThreadPopoutStore((state) =>
    state.popouts.some((popout) => popout === surface),
  );
  const spaceWindowOpen = useSpaceWindowStore((state) =>
    state.windows.some((entry) => entry === surface),
  );
  return surface !== undefined && !popoutOpen && !spaceWindowOpen;
}

export function subscribePopoutSurfaces(listener: () => void): () => void {
  const stopPopouts = useThreadPopoutStore.subscribe(listener);
  const stopSpaceWindows = useSpaceWindowStore.subscribe(listener);
  return () => {
    stopPopouts();
    stopSpaceWindows();
  };
}
