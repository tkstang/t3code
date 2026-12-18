# Working shelf slots

Branch `tkstang/working-shelf-slots-<nightly>`. Code is marked with a `Fork:` comment
on `WORKING_INCLUDES_PINNED_AND_GROUPED` in `Sidebar.tsx`; the rest of the change has
plain comments.
With the Working section on, every working thread waits in Working, pinned threads
and thread-group members too. Only the working thread moves. Its group and the rows
around it keep their places, and when it stops working it returns to the exact place
it left in Pinned or in its group. Decisions live in the `custom-t3` Meta; each one
below carries its ID (`dec_…`). Read them there with
`metas orient custom-t3 --part decisions`.

> **Before changing anything here:** if a change would reverse or weaken a decision
> below, stop and ask Thomas. When he agrees, record the new decision in `custom-t3`
> with `replaces` and update this page in the same change.

Nothing on this page is a setting. The behavior is a constant in the web sidebar
(`WORKING_INCLUDES_PINNED_AND_GROUPED = true`) and applies whenever the stock Working
section is on and the sidebar is not in folder layout. Nothing new is stored or sent
to the server; order keys are the stock `pinOrderKey` and `activeOrderKey`.

## Base and upgrade

The branch is cut from the nightly tag itself. Needs Input and Sidebar attention
stack on top of it, so on a new nightly rebase this branch first, then the others.
Keep the branch and carry it onto each new nightly. (dec_gwfufgoovyha)

What usually conflicts:

- `partitionThreadList` in `packages/client-runtime/src/state/threadList.ts`.
  Upstream reorders sections here (it moved groups first in Working, Active and
  Snoozed), and
  the fork's section and sort logic sits in the same lines.
- The drag-and-drop code in `apps/web/src/components/Sidebar.tsx`: the key maps
  returned by `useSidebarThreads`, the optimistic drop in `partitionSidebarThreads`,
  `isOptimisticDropReleased`, the group move and the single-row drop plan.

Upgrade checks in the combined app:

- Run a pinned thread. It moves to Working and, after it finishes, returns to the
  same place in Pinned.
- Run one member of a group (pinned or not). Only that member moves to Working; the
  group and its other members stay where they were, and the member returns to its
  place in the group.
- Run the only pinned member of a pinned group. The group stays in Pinned.
- With a group member working, close the Working shelf and drag the group. The
  group moves, and reordering still works afterwards.
- Drop a row just above or below a group whose first member is working. It lands
  next to where the group shows, not elsewhere.
- Mobile keeps stock behavior: pinned and grouped threads stay in place there.

## Behavior

| Behavior                                                                                                                                                                                                    | Why                                                                                                                          | Decision             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| With the Working section on, a pinned thread or a group member that is working lists in Working, one thread at a time. Snoozed and settled threads never move to Working.                                   | Not recorded beyond the decision to keep the patch.                                                                          | dec_gwfufgoovyha     |
| A thread in Working keeps its place in the section it left. It is sorted with that section, then left out, so the rows around it and the rest of its group do not move, and it returns to that exact place. | Not recorded beyond the decision to keep the patch.                                                                          | dec_gwfufgoovyha     |
| A pinned member that is working still keeps its group in Pinned. An unpinned member of a pinned group that is working holds its place in that group, even when every pinned member is away.                 | Keeps the group in place while members work (commit message and code comments).                                              | dec_gwfufgoovyha     |
| Ungrouped, unpinned threads behave as stock: they move to Working and come back in upstream's return order.                                                                                                 | Stock behavior, not part of this feature.                                                                                    | none recorded        |
| Working lists threads by latest send. Groups are not moved first there, but a group's members sit together at its newest member's place. Active and Snoozed list groups first, as upstream does.            | Thomas likes Working's order as it is and agreed to let the other two follow upstream.                                       | dec_okkmikt65lmi     |
| A pinned thread that stops working gets the same short exit grace (2 seconds) as other Working threads before it leaves Working.                                                                            | Pinned threads now also wait in Working, so their return needs the same grace (code comment).                                | agent call           |
| A group heading in Working offers no Pin group or Unpin group. Pin those members one by one.                                                                                                                | The heading there lists only the members that are away working (code comment).                                               | agent call           |
| A drop beside a group whose first member is away in Working lands where the group shows. The first listed member stands in for the away member's key.                                                       | Drop bounds read the first listed member, which otherwise has the wrong key (code comment).                                  | agent call           |
| Dragging a row out of a group whose place is held by a member in Working gives no key to the next member.                                                                                                   | The away member keeps the group's place, so no heir has to inherit the dragged row's key (code comment).                     | agent call           |
| Dragging a group moves its members that are away in Working too, and writes their keys even while the Working shelf is closed.                                                                              | Otherwise the move was a no-op or the drop waited for keys that never landed, leaving reordering disabled (commit messages). | agent call (bug fix) |
| During a drop, a dropped thread that is working shows in Working; otherwise it shows in the section it was dropped into. A drop into Settled always shows in Settled.                                       | Not recorded.                                                                                                                | agent call           |
| Mobile and the shared thread list V2 keep stock behavior; only the web sidebar turns this on.                                                                                                               | Not recorded.                                                                                                                | none recorded        |

## Key files

- `packages/client-runtime/src/state/threadList.ts`: `partitionThreadList` takes the
  opt-in `workingIncludesPinnedAndGrouped` and returns `pinnedPlaces` and
  `activePlaces`, the section order including threads away in Working.
- `packages/client-runtime/src/state/threadGroups.ts`: `placePinnedGroups` takes
  `pinnedElsewhere`, pinned members listed in Working that still hold their group.
- `packages/client-runtime/src/state/threadInbox.ts`: `createInboxReturnTracker`
  takes `pinnedThreadsWork` for the exit grace.
- `apps/web/src/components/Sidebar.tsx`: the `WORKING_INCLUDES_PINNED_AND_GROUPED`
  constant, stand-in key maps, `listedThreadByKey` for members a closed shelf does not
  render, group moves and drop planning.
- `apps/web/src/components/Sidebar.logic.ts`: `standInGroupLeadKeys` and
  `dragKeysWithStandIns`.
- `apps/web/src/components/sidebar/SidebarThreadGroup.tsx`: no Pin group in Working.
- Tests: `threadList.test.ts` ("partitionThreadList with pinned and grouped threads
  in Working"), `threadInbox.test.ts` (`pinnedThreadsWork`) and
  `Sidebar.logic.test.ts` (`standInGroupLeadKeys`, `dragKeysWithStandIns`).

## Interaction with other fork branches

- Needs Input and Sidebar attention are built on top of this branch.
- Sidebar attention makes Working a flat list without group headings
  (dec_k3ivfqodqers). In the combined app no group heading shows in Working, so the
  missing Pin group there only matters when this branch runs alone.

## Constraints shared with the rest of the fork

- English-only strings; the translation catalogs stay untouched and the i18n step of
  `check:changed` is the accepted failure. (dec_a5lwoosesmiv) This branch adds no
  UI strings.

## Ports

Conflicts that needed judgment when the feature moved to a new nightly (`fork/dry-run.sh` prints these).

- **6288** (2026-12-15), `threadList.ts`: upstream #55980 lists project-folder rows flat, in send order. Kept that for `sortActiveBySend` and applied it to `activePlaces`, which also holds the working rows away in the shelf. `threadList.test.ts`: upstream added a file of the same name; both suites now live in it.
- **6431** (2026-12-18), `threadInbox.ts`: upstream rewrote `createInboxReturnTracker` around cached per-thread state and a `moved` check. Re-applied `pinnedThreadsWork` in its `excluded` test only.
- **6431** (2026-12-18), `Sidebar.tsx`: upstream builds the drag-order keys only during a drag, in `deriveSidebarReorderKeys`. This branch's stored and stand-in keys (`pinnedStoredKeysById`, `activeBaseKeysById`, the `standInGroupLeadKeys` maps) moved into it, sorted over `activePlaces`, and its reorderable check keeps the `listedThreadByKey` fallback for members in a closed shelf.
