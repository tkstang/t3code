# Space windows

Branch `tkstang/space-window-<nightly>`, cut from the combined `tkstang/custom-<nightly>` because it
builds on Spaces (`fork/features/spaces.md`) and upstream's thread pop-out windows. Edits in
upstream files are marked `custom: … (tkstang/space-window)`. Desktop only: right-click a Space
pill and pick **Open in new window** to show that one Space in its own window, with its own
sidebar and its own open thread.

> **Before changing anything here:** if a change would reverse or weaken a decision below,
> stop and ask Thomas. When they agree, record the new decision in the `custom-t3` Meta and
> update this page in the same change.

Nothing new is stored. Which windows are open, and the thread each shows, live only in memory;
windows are not remembered or restored.

## Base and upgrade

Rebase onto each nightly's combined branch, after Spaces. Upstream files this branch edits,
where a nightly can conflict:

- `apps/web/src/threadPopoutStore.ts`: `export` on `mirrorDocumentStyles`,
  `makeNodesWithThisDocument`, `createPopoutContainer` and `stylesLoaded`, and
  `focusedClipboard` reading a focused Space window through `registerFocusedSpaceWindowReader`
  (a registration, so the two stores don't import each other).
- `apps/web/src/components/ThreadPopoutHost.tsx`: `export` on `startPopoutWindow`.
- `apps/web/src/components/Sidebar.tsx`: the host seam (below), in about a dozen marked hunks.
- `apps/web/src/routes/__root.tsx`: `<SpaceWindowHost />` beside `<ThreadPopoutHost />`.
- One-line switches from the thread pop-out to `popoutSurface.ts`: `contextMenuFallback.ts`,
  `confirmDialog.ts`, `lib/desktopPasteAsText.ts`, `components/DialogWindow.tsx` and
  `components/ui/toast.tsx`.
- Fork files: `SidebarSpaceBar.tsx` (the menu item), `useSpaceNarrowing.ts`,
  `useSpaceRouteReveal.ts` and `useSidebarInboxThreads.ts` (scope reads through
  `useSidebarSpaceScope`), `sidebarSpaces.logic.ts` (`resolveFixedSpaceScope`).

Upgrade checks in the desktop app (a browser build never shows the menu item):

- Right-click a Space pill: **Open in new window** is first. User Spaces, Unspaced included,
  have it; All and Automations don't.
- The window opens at 1080×800, titled with the Space's name, its sidebar headed by the name
  clear of the traffic lights (and flush in full screen). No Space bar, no project dropdown.
- The sidebar lists exactly that Space, whatever the main window holds; switching Spaces in the
  main window leaves it alone. Adding a project to the Space shows up in the window.
- Clicking a row opens the thread on the right; the main window's route does not change.
  Cmd+1…9 and thread traversal in the main window move only the main window, and in the Space
  window only the Space window.
- Asking again for the same Space raises its window. Deleting the Space closes it. Closing it
  leaves the main window as it was.
- New thread, and its keys (`chat.new`, `chat.newLocal`), start a draft on the right, in the
  open thread's project when the Space lists it and otherwise in the Space's first project; the
  main window stays put. A project row's or group's new thread and a draft row open there too,
  and a sent draft stays open as its thread.
- Settings links and the project menu's settings go to the main window and bring it to the front.
  Settling the open thread moves to the next card or shows "Pick a thread"; it never starts a
  thread in the main window. Archiving it from the window starts a draft in its project, and
  deleting it opens the next thread or shows "Pick a thread", as the main window does.
- The sidebar can be resized by dragging its edge (double-click resets it); every Space window
  shares the width, apart from the main window's.
- Menus, confirm dialogs, toasts and copy buttons used inside the Space window appear in and
  work in that window.

## Behavior

| Behavior                                                                                                                                                                                                                                                               | Why                                                                                                                                                             | Decision               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Built on the thread pop-out mechanism: `desktopBridge.allowThreadPopout(name)` then `window.open("about:blank", name, "popup")`, drawn by the main page. The desktop sizes and styles it as a pop-out. Names are `t3-space-window:<n>`, fresh each time.               | Web-only change; the desktop already handles named pop-outs.                                                                                                    | Thomas, 2026-12-15     |
| One window per Space. Asking again raises it; a request while one is opening is dropped. Windows are not remembered or restored, and the main window stays open.                                                                                                       | Keep the prototype small.                                                                                                                                       | Thomas, 2026-12-15     |
| The window shows one fixed Space: the sidebar's Space selection and project filter come from the window, recomputed each render (`resolveFixedSpaceScope`), never narrowed, and never written back. No Space switching.                                                | A window is that Space.                                                                                                                                         | Thomas, 2026-12-15     |
| The open thread is the window's own (`openTargets` in `spaceWindowStore`), shown in a non-embedded `ChatView`. A thread popped out on its own shows upstream's "This thread is in its own window" instead; a deleted, archived or hidden thread shows "Pick a thread". | Independent of the main window's route.                                                                                                                         | Thomas, 2026-12-15     |
| New thread, its keys and draft routes open in the window; a sent draft keeps its `ChatView` key as its thread. New thread never opens the project picker: it takes the open thread's project or the Space's first.                                                     | New thread opened its draft in the main window, which Thomas found surprising.                                                                                  | Thomas, 2026-12-18     |
| Anything that is not a thread or draft route goes to the main window, which comes forward.                                                                                                                                                                             | The window only has a sidebar and a chat.                                                                                                                       | Thomas, 2026-12-15     |
| The sidebar has its own resize handle and a width stored apart from the main window's.                                                                                                                                                                                 | Upstream's rail resizes only a collapsible sidebar, and this one is fixed; Thomas found it could not be resized.                                                | Thomas, 2026-12-18     |
| No dragging in the Space window's sidebar: reordering, moving threads to a folder and dropping files are off.                                                                                                                                                          | Context drags read `document.elementFromPoint` of the main document and file drops wait on the main window's history; neither is verified in a second document. | agent call, 2026-12-15 |

## How it works

- `spaceWindowStore.ts` opens, raises and closes the windows, holds each window's open thread,
  and tracks which of the main window, a thread pop-out or a Space window the user last worked
  in. It sets `--workspace-controls-left` on the window's body (macOS, not full screen).
- `components/SpaceWindowHost.tsx` portals each window with the pop-out's providers
  (`OwnerWindowContext`, `PortalContainerContext`, `ConfirmDialogHost`, `SharedTooltipProvider`,
  one `ComposerHandleContext`), `startPopoutWindow` for its keys and focus, and a router whose
  `navigate` sends thread and draft routes to the window and everything else to the main window.
  The router's `state` and history are still the main window's, so `useHandleNewThread` and
  `useThreadActions` read the window's open item from `spaceWindowStore` (a sent draft counting as
  its thread) and watch it in place of history; the main window's splits are ignored, and a
  delete that would go home empties the window instead. The host registers `chat.new` and
  `chat.newLocal` after `startPopoutWindow`, whose scope would send them to the main window.
  Layout: a `Sidebar collapsible="none"` in a `SidebarProvider` with no storage key and its own
  resize handle, then the chat.
- `components/sidebar/sidebarHost.ts` is the seam. With no host (the default), the sidebar is
  upstream's. With one, `Sidebar.tsx` takes its open thread or draft from the host (no utility
  page), opens rows through `host.open`, starts New thread through `host.newThread`, reads the
  open thread for settle and snooze through `readRouteThreadKey(router, host)`,
  binds its jump keys to its own window, hides the Space bar and scope dropdown, and shows
  `SpaceWindowTitle` instead of the brand header. `useSidebarSpaceScope()` gives the Space hooks
  the fixed Space.
- `popoutSurface.ts` lets the app-wide surfaces that pick a window (context menus, confirm dialogs,
  `DialogWindow`, toasts, paste-as-text) see Space windows as well as thread pop-outs.

## Deferred

- Thread notifications: a thread shown only in a Space window still notifies as unseen.
- A "shown in another window" placeholder in the main window's `ThreadRouteView`; the same
  thread can be open in both windows.
- Per-window multi-select: Cmd/Shift-click selection is shared with the main window.
- Dragging between windows, and dragging inside the Space window.

## Known gaps

- The terminal drawers look windows up through thread pop-outs only; in a Space window they
  may act on the main window's copy. Thread find, the link-PR dialog and panel focus use
  `threadWindowFor`, which picks a Space window showing the thread only while it has the
  keyboard, so a thread open in both windows can find in the wrong one.
- `SidebarProvider` reads the mobile breakpoint from the main window's width.
- Jump hints (holding Mod) may show in both windows.
- One empty draft per project, as upstream keeps it: New thread for a project whose empty draft the
  other window shows resets that draft's options and opens it in both windows.
- A sent draft's hand-over waits on the main document's animations only, so it can land partway
  through the Space window's.

## Key files

All under `apps/web/src/`:

- `spaceWindowStore.ts`, `spaceWindowActions.ts`, `popoutSurface.ts`
- `components/SpaceWindowHost.tsx`
- `components/sidebar/sidebarHost.ts`, `components/sidebar/SpaceWindowTitle.tsx`
- `components/sidebar/spaces/sidebarSpaces.logic.ts` (`resolveFixedSpaceScope`)
- Tests: `spaceWindowStore.browser.test.ts`, the fixed-scope cases in
  `sidebarSpaces.logic.test.ts`, the host case at the end of `Sidebar.browser.test.tsx`, and
  the browser case in `SidebarSpaceBar.browser.test.tsx`. The desktop-only menu item is checked
  by hand: the repo bans `vi.mock`, which a test of the supported case would need.

## Constraints shared with the rest of the fork

- English-only strings; the translation catalogs stay untouched. (dec_a5lwoosesmiv)
- Spaces stay device-local; this feature reads them and writes nothing to the Spaces store.
