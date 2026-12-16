// Custom (tkstang/space-window): the other windows this page draws into, thread pop-outs and Space
// windows alike, for the app-wide surfaces (menus, dialogs, toasts, clipboard) that pick a window.
import type { ScopedThreadRef } from "@t3tools/contracts";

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

/**
 * The thread the surface shows: a pop-out's own, a Space window's open thread (null while it shows
 * none), or `routeThreadRef` for the main window.
 */
export function useSurfaceThreadRef(
  surface: PopoutSurface | undefined,
  routeThreadRef: ScopedThreadRef | null,
): ScopedThreadRef | null {
  const spaceId = surface !== undefined && "spaceId" in surface ? surface.spaceId : null;
  const spaceThread = useSpaceWindowStore((state) =>
    spaceId === null ? null : (state.openThreads[spaceId] ?? null),
  );
  if (surface === undefined) return routeThreadRef;
  return "threadRef" in surface ? surface.threadRef : spaceThread;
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
