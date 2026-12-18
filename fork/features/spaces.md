# Spaces and the automation filter

Branch `tkstang/spaces-<nightly>`. Edits in `Sidebar.tsx` are marked
`custom: … (tkstang/spaces-poc)`; edits in other upstream files are unmarked.
Spaces are named, device-local sets of whole projects and thread groups. They sit on
top of upstream's project filter and are switched from a row of pills under the
sidebar search, by a two-finger trackpad swipe, or with Ctrl+Alt keys. An optional
Unspaced Space lists everything no other Space claims. The branch also carries the
original automation filter (Show, Hide unless they need me, Show only automations).
This page records what the feature does, why, and which choices must not be undone
casually. Decisions live in the `custom-t3` Meta; each one below carries its ID
(`dec_…`). Read them there with `metas orient custom-t3 --part decisions`.

> **Before changing anything here:** if a change would reverse or weaken a decision
> below, stop and ask Thomas. When he agrees, record the new decision in `custom-t3`
> with `replaces` and update this page in the same change.

> **Extended and partly replaced by sidebar attention.** In the combined build,
> `fork/features/sidebar-attention.md` (on `tkstang/custom-6183`) adds hidden-thread
> rules, the Filters button (it replaces the bot button), the Automations Space (it
> replaces "Show only automations"), the Show automations toggle (it replaces the
> Show/Hide/Only setting and migrates it), environment nicknames and needs-input
> badges on Space pills. It also removes "Count agent-launched threads". This page
> describes Spaces as it is on its own branch.

Everything on this page (Spaces, their order and members, the picked Space, the
automation filter mode, the agent-launched option and the swipe switch) is stored per
device in localStorage under `t3code:custom:sidebar-spaces:v1`. The project filter a
Space writes to stays in upstream's own device-local `t3code:ui-state:v1`. Nothing syncs between
devices or reaches the server. Another window of the same app (a pop-out) picks up
changes through the `storage` event.

## Base and upgrade

The branch is cut from the nightly tag (for 6183, `v0.1.17-nightly.20261214.6183`).
In the integration branch it is merged onto the Needs Input base. That merge stops on
a known conflict in `Sidebar.tsx`; run `fork/resolve-spaces-needs-input.py` from the
integration worktree root. It keeps both sides in three places: the
`hideSidebarInboxRows(partitionSidebarThreads(…))` wrap with `needsInputEnabled`, the
`hiddenInboxCount: hiddenAutomationCount` destructure next to `pinnedPlaces` and
`activePlaces`, and the `!checkOlder &&` empty-list guard ahead of
`needsInputThreads.length`. It fails loudly if those hunks change shape; then resolve
by hand with the same intent.

Other upstream files the branch edits, where a nightly can conflict: `Sidebar.tsx`
(more hunks than the three above), `HistorySwipeNavigation.tsx`,
`state/olderSettledShelf.ts`, `settings/settingsSearch.ts`, `SettingsSidebarNav.tsx`,
`SettingsScopeSentence.tsx`, `ProjectSettingsPanel.tsx`, `SidebarProjectScopeMenu.tsx`,
`SidebarThreadGroup.tsx` and `SidebarDraftBlock.tsx`. `routeTree.gen.ts` is generated
by TanStack Router; regenerate it instead of merging it by hand.

Upgrade checks in the combined app:

- A project in a Space contributes all its threads. A group contributes only its
  members, across hosts. Hidden rows keep their return positions in Working. Check
  older history (Check older threads) as well as loaded counts.
- With Unspaced, even an open thread stays out while another Space claims its project
  or group. Removing that claim brings it back if no other claim remains.
- Both the fixed header (search and pills) and the thread list switch Spaces on a
  swipe, without navigating history, even at the first or last Space. A swipe over the
  chat still navigates history. A simulated wheel event cannot verify a physical
  trackpad's momentum, so try a real trackpad.
- Ctrl+Alt+←/→ steps between Spaces and Ctrl+Alt+0–9 picks All or a Space.
- Right-click a Space pill: Rename Space…, Move left, Move right, Manage Spaces….
- Settings shows Spaces under a **Custom T3** heading, and Settings → Projects shows a
  Spaces row for each project that isn't archived.
- On the Spaces branch alone: the ⋯ menu's Automation threads setting hides and shows
  automations as described below. In the combined build this is replaced (see the
  note above).

## Spaces and switching

| Behavior                                                                                                                                                                                                                                                                                                                                                                                                      | Why                                                                                                                        | Decision                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| A row under the sidebar search shows an **All** pill, then one pill per Space in list order, and a ⋯ menu. Pills wrap, up to about three rows, then scroll. The ⋯ menu's Switch Space list also shows full names for truncated pills.                                                                                                                                                                         | Arc-like Spaces to switch between, mainly for filtering.                                                                   | none recorded; Thomas's stated preference `mem_h5z4jooba7ts`    |
| Picking a Space writes its project keys through the project filter's own setter and stores the pick (Space ID and the keys written) apart from the filter. The pick holds while the filter still has those keys. Change the filter by other means and the bar marks All for an empty filter, else a Space with projects and no groups whose stored keys match exactly, else shows **Custom**.                 | A manual filter change should read as Custom, not silently as a Space.                                                     | none recorded (review fix, commit b9f3b68c3b)                   |
| A held Space follows its members live: editing its projects rewrites the filter keys. Unspaced is also rewritten when a host connects, a project is added, or another Space claims a project; a listed Space's keys don't depend on what has loaded. Nothing is written before any project has loaded.                                                                                                        | Startup must not flash an empty Space.                                                                                     | none recorded (code comment)                                    |
| A Space with no projects writes a placeholder key (`space-empty:<id>`) to the filter, because an empty filter means All upstream. With no groups either, it lists nothing and shows **No projects**; with groups, it lists only their members.                                                                                                                                                                | An empty Space must not read as All.                                                                                       | none recorded (review fixes, commits b9f3b68c3b and ff86bcd2af) |
| A listed Space keeps project keys whose project hasn't loaded yet. Settings shows them as `Unavailable · <key>`.                                                                                                                                                                                                                                                                                              | The Space survives a slow or offline host.                                                                                 | none recorded (code comment)                                    |
| With a Space held, opening a thread from outside it (history, a link, the palette) lists that one thread in place, in its project's folder in folder layout, instead of upstream's widening to All. The project's other rows stay hidden, and the folder is never kept open empty.                                                                                                                            | Upstream widens the filter to All and saves it, which would drop the Space.                                                | none recorded (review finding P2 in `mem_vng3zxqjp6mb`)         |
| Two-finger horizontal swipe over the sidebar (header and list) steps one Space per gesture: left for next, right for previous. Order is All, then Spaces; it stops at either end. From Custom, back goes to All and forward to the first Space. While Space swipes are on, a swipe starting in the sidebar never goes to history, even at an end. Swipes over the chat still go to history.                   | Arc-like switching; stopping at the ends follows Arc (code comment). Why sidebar swipes never reach history: not recorded. | none recorded; `mem_h5z4jooba7ts`. Isolation: commit b840c40966 |
| Swipes are read from wheel `deltaX` (Chromium has no page swipe event): 140 px per swipe, one move per gesture, the first event fixes the axis, pinch zoom (Ctrl+wheel) and Shift+wheel are ignored, inner horizontal scrollers keep their own scroll. Listeners are passive.                                                                                                                                 | A vertical list scroll that drifts sideways must stay a scroll, and nothing else may be blocked.                           | none recorded (code comments)                                   |
| Swipes are on only while "Swipe to switch Spaces" (⋯ menu, default on) is checked and at least one Space exists.                                                                                                                                                                                                                                                                                              | not recorded                                                                                                               | none recorded                                                   |
| Ctrl+Alt+←/→ step between Spaces and Ctrl+Alt+0–9 pick All (0) or the nth Space, anywhere in the app while the sidebar is mounted. Shift, Meta, key repeat, AltGr and IME composition are ignored; a shortcut is consumed only when it selects a Space. Digits match the physical key.                                                                                                                        | Alt changes `event.key` on macOS; AltGr types characters on Windows; IME owns its keys.                                    | none recorded (code comments)                                   |
| Right-click (or Shift+F10 / the Menu key) on a Space pill: Rename Space… (a dialog), Move left, Move right, then Manage Spaces…. On All, only Manage Spaces…. The pick is not changed.                                                                                                                                                                                                                        | not recorded                                                                                                               | none recorded (commit b840c40966)                               |
| The ⋯ menu holds Switch Space, Manage Spaces…, Save project filter as Space… (needs a filter), Add Unspaced (when there is none), Move _Space_ left and Delete _Space_ for the active Space, Save filter into _Space_ (when the filter is Custom), Swipe to switch Spaces, and the automation filter. Delete here has no confirmation; Settings asks first. Deleting the held Space resets the filter to All. | not recorded                                                                                                               | none recorded                                                   |
| A new Space's ID is a slug of its name; `all` is reserved. Stored state is read leniently: one bad entry is dropped instead of resetting everything.                                                                                                                                                                                                                                                          | not recorded                                                                                                               | none recorded                                                   |

## Membership and Unspaced

| Behavior                                                                                                                                                                                                                                                                                                                                             | Why                                                                                                                                           | Decision                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| A Space holds whole projects (logical project keys, which span hosts) and thread groups (by group ID, on any host). A group keeps its ID while its hosts are offline.                                                                                                                                                                                | Thomas wants individual groups and whole projects in a Space.                                                                                 | dec_j4ww7frdkzc4                                       |
| The saved project filter holds only whole projects. Group members are checked row by row after partitioning; the partition and folders are limited to projects that hold a member.                                                                                                                                                                   | Widening the filter to a group's projects would admit every unrelated thread in them. Checking after partitioning keeps Working return slots. | none recorded (code comments)                          |
| "Add to Space" on a project folder's right-click menu (not on archived projects), on a project's right-click in the project scope picker, and in a thread group's menu. Each lists the Spaces (not Unspaced) as checkboxes plus "New Space from project" or "New Space from group", which names the Space after it (adding " 2" and so on if taken). | Thomas wants to include individual groups and whole projects in an existing Space.                                                            | dec_j4ww7frdkzc4                                       |
| In the project scope picker, right-click or Shift+F10 on a project row now opens the project folder menu (which still has Project settings); clicking the gear still opens settings.                                                                                                                                                                 | not recorded                                                                                                                                  | none recorded                                          |
| With a group Space held, search covers all connected hosts and projects. With a group Space, or Unspaced while any Space holds a group, Settled counts only loaded rows; while older history remains it is labeled **Settled (loaded)** and **Check older threads** loads one more page of older history at a time.                                  | Servers report totals per project, not per group, and a group's older members can be in any project.                                          | none recorded (code comments; rollup rol_xrhrpdxptmkf) |
| Drafts follow the same membership as threads.                                                                                                                                                                                                                                                                                                        | not recorded                                                                                                                                  | none recorded                                          |
| **Unspaced** (Add Unspaced in the ⋯ menu or Settings) lists threads whose project and group are both outside every other Space. Its membership updates by itself. It is added just after All; if an everything-else Space already exists, its name and position are kept. Only one can exist.                                                        | Thomas wants to find everything left unassigned alongside All, Personal and PMC.                                                              | dec_5kpvoewdgyy6                                       |
| Unspaced never lists a claimed thread, not even the open one. Other Spaces still reveal the open thread.                                                                                                                                                                                                                                             | not recorded                                                                                                                                  | none recorded (ckp_5phr6dpi2ejo)                       |

## Settings

| Behavior                                                                                                                                                                                                                                 | Why                                                                                              | Decision                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Settings → Spaces (`/settings/spaces`, layers icon) sits under its own visible **Custom T3** heading, right after the stock preferences group. Search finds it by "Spaces", "Custom T3" or "Unspaced".                                   | Thomas wants custom settings set apart from stock T3, even while Spaces is the only custom page. | dec_fut7tnpqoeo2 (replaces dec_lgap7hqpkzxe; itself replaced by dec_4sa6bv5p7tig, which adds a Sidebar page in the combined build) |
| The page lists Spaces in order with "N projects · M groups" (or "Everything else"), up and down buttons, an Add Space field and Add Unspaced (when there is none). Order here is the pill, swipe and Ctrl+Alt order; All stays first.    | Thomas suggested a single place to edit the memberships the sidebar offers.                      | dec_lgap7hqpkzxe (the reason is from this one; replaced by dec_fut7tnpqoeo2, which keeps these controls)                           |
| Edit Space: rename (saves on blur or Enter, Escape reverts), Delete with a confirm step, and a filter field over two checkbox lists, Projects and Thread groups. Unspaced has no lists.                                                  | not recorded                                                                                     | none recorded                                                                                                                      |
| The groups list comes from loaded, unarchived threads. A group whose members haven't loaded doesn't appear unless it is already in the Space (then `Unavailable · <id>`).                                                                | The client only knows groups through loaded threads.                                             | none recorded (`mem_6faewcp4gf6d`)                                                                                                 |
| The page is marked device-only in the settings scope sentence.                                                                                                                                                                           | The settings are device-local.                                                                   | none recorded                                                                                                                      |
| Settings → Projects shows a **Spaces** row for each project that isn't archived ("Include all threads from this project on this device.") with an Add to Space menu. It is the one fork setting in Settings outside the Custom T3 group. | Thomas accepted it staying in Projects (rollup rol_xrhrpdxptmkf).                                | none recorded                                                                                                                      |

## Automation filter (original)

| Behavior                                                                                                                                                                                                                                                                                                                                                                                              | Why                                                                              | Decision                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------- |
| The ⋯ menu's Automation threads setting: Show in the list (default), Hide unless they need me, or Show only automations. When not Show, a bot button appears in the Space bar; it toggles between Hide and Only, and in Hide shows how many automation rows it hid in the current scope.                                                                                                              | Thomas asked for an option to filter automation threads out of the main sidebar. | none recorded; preference `mem_6ktcmqfln6y6`          |
| An automation is a thread tagged `automation`, a thread a recurring scheduled task is bound to (one-shot wake-ups don't count), a workflow run, or a per-run task thread. A per-run thread must match an unbound task on project, title, creator and creation source, be created between the task's creation (−60 s) and its last run (+10 min), and have user messages none of which a person typed. | Hide only on positive evidence; a title match alone hid ordinary threads.        | none recorded (review finding P1, `mem_vng3zxqjp6mb`) |
| "Count agent-launched threads" (off by default) also treats agent-created MCP threads as automations.                                                                                                                                                                                                                                                                                                 | not recorded                                                                     | none recorded                                         |
| Hide keeps an automation listed while it is pinned, open, or needs Thomas: approval, question, guest or subagent request, unseen failure or usage limit. A ready plan may stay hidden.                                                                                                                                                                                                                | Hide mode dropped threads with guest requests (review finding P1).               | none recorded (`mem_vng3zxqjp6mb`)                    |
| Only hides everything except automations and the open thread, including rows in Needs Input when that branch is merged. Space scope removes Needs Input rows the same way.                                                                                                                                                                                                                            | Otherwise an unrelated approval leaks into the Automations view.                 | none recorded (commit 504f686445)                     |
| Rows leave after partitioning, so the Working observer and older-Settled accounting still see them. Search ignores the automation filter, but not the Space.                                                                                                                                                                                                                                          | Hidden rows must keep their return positions and counts.                         | none recorded (commit b9f3b68c3b)                     |
| Automation detection reads raw V2 thread shells and the live scheduled-task list, only while the filter is not Show. Task lists are read for connected hosts; a host's last task list is kept while it is away, so its rows stay classified. No server or contract change.                                                                                                                            | Shells in the sidebar model drop `createdBy`, `creationSource` and `tags`.       | none recorded (code comments)                         |

## Key files

All under `apps/web/src/`:

- `components/sidebar/spaces/sidebarSpaces.logic.ts`: Space model, held selection,
  scope keys, Unspaced, route reveal, swipe tracker, row membership.
- `components/sidebar/spaces/sidebarSpacesStore.ts`: Zustand store and the
  `t3code:custom:sidebar-spaces:v1` key.
- `components/sidebar/spaces/SidebarSpaceBar.tsx`: pills, Space right-click menu,
  rename dialog, ⋯ menu, bot button.
- `components/sidebar/spaces/useSpaceSwitchGestures.ts`: swipes and Ctrl+Alt keys;
  sets `data-space-swipes` on `[data-app-sidebar]`, which
  `components/HistorySwipeNavigation.tsx` skips.
- `components/sidebar/spaces/useSpaceRouteReveal.ts`,
  `useSidebarInboxThreads.ts`: what the sidebar hides for a Space and the filter.
- `components/sidebar/spaces/automationThreads.logic.ts`, `automationKeysAtom.ts`,
  `useAutomationThreadKeys.ts`: automation detection and filtering.
- `components/sidebar/spaces/SpaceMembershipMenu.tsx`: Add to Space menus.
- `components/settings/SpacesSettingsPanel.tsx`, `routes/_chat.settings.spaces.tsx`,
  `components/settings/settingsSearch.ts` (Custom T3 heading).
- `components/Sidebar.tsx`: the wiring; `state/olderSettledShelf.ts`: `hasOlder` and
  `loadNext` for Check older threads.

## Constraints shared with the rest of the fork

- Device-local storage, in its own localStorage key and not in ClientSettings: the
  official desktop decodes client settings with the upstream schema, which would drop
  fields a custom frontend adds.
- English-only strings; the translation catalogs stay untouched and the i18n step of
  `check:changed` is the accepted failure. (dec_a5lwoosesmiv)

## Ports

Conflicts that needed judgment when the feature moved to a new nightly (`fork/dry-run.sh` prints these).

- **6288** (2026-12-15), `Sidebar.tsx` older-Settled "Show more": upstream renamed `olderSettledShelf.failed` to `olderSettledFailed`; kept the group-filter `pageOlder` branch. The new flag also requires fewer listed rows than the visible count, which a group filter sets to 0, so in a group Space the button reads the shelf's own `failed` (`olderPageFailed`).
- **6431** (2026-12-18), `Sidebar.tsx`: upstream dropped the minute from the partition's `clockKey`; the `hideSidebarInboxRows` call follows. `SidebarDraftBlock.tsx`: `useSidebarDrafts` takes both upstream's `excludedEnvironmentIds` and the Space `includes`. Merging onto needs-input, `resolve-spaces-needs-input.py` no longer matches the hunk shape; resolved by hand (rerere holds it).
- **6431** (2026-12-18), upstream's environment filter (#25069): `changeEnvironmentFilter` rewrote the project filter's keys, which ended a held Space, so a held Space now keeps its keys and hidden environments leave its listing through the thread filter. Upstream's cached `searchableThreads` passed through `hideSidebarInboxRows`, so search in a Space found rows outside it; hidden rows now leave it too.
- **6431** (2026-12-18), space-dropdown: `SpaceProjectScopeMenu` takes upstream's environment props, and the split menu shows the same `SidebarEnvironmentFilter`, label and warning dot as upstream's menu.
