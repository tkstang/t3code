# Needs Input

Branch `tkstang/needs-input-<nightly>`, stacked on `tkstang/working-shelf-slots-<nightly>`.
Threads that wait on Thomas (an approval, a question, a subagent request or a guest
message) list in a Needs input section at the very top of the sidebar, above Pinned.
Each one keeps its place in Pinned, its group or Active while it waits, and returns
there once answered. The code has no `custom:` markers; search for `needsInput`,
`needs-input` and `isThreadAwaitingUser`. Decisions and preferences live in the
`custom-t3` Meta; each one below carries its ID. Read them with
`metas orient custom-t3 --part decisions` or `metas record get <id>`.

> **Before changing anything here:** if a change would reverse or weaken a decision
> or preference below, stop and ask Thomas. When he agrees, record the new decision in
> `custom-t3` with `replaces` and update this page in the same change.

The section's styling (bold titles colored by kind, amber approvals and indigo
questions, the hairline divider) and the rule that hidden threads still list here
belong to another feature. See `fork/features/sidebar-attention.md`.

## Base and upgrade

Start each nightly's Working shelf branch at the target tag, then rebase this branch
onto it. Never rebase it alone. The sidebar-attention branch builds on this one and
on Spaces, so rebase it after both.

What usually conflicts on a nightly upgrade:

- `packages/client-runtime/src/state/threadList.ts`, when upstream changes how
  sections sort (seen at 6068, which brought upstream #51400 and its groups-first
  order; see dec_okkmikt65lmi). The shelf and Needs Input share this conflict.
- `apps/web/src/components/Sidebar.tsx`, when Spaces is merged onto Needs Input. The
  script `fork/resolve-spaces-needs-input.py` resolves the known hunks: the partition
  call (Spaces wraps it in `hideSidebarInboxRows`, Needs Input passes
  `needsInputEnabled`), the returned `pinnedPlaces` and `activePlaces`, and the
  empty-list guard (keep `!checkOlder &&` before `needsInputThreads.length +`). It
  lives on `tkstang/fork-tools-<nightly>` and the combined branch, not on `fork/main`.
  Inspect the conflict first and run the script from the integration root only when
  the hunks match; it stops with an assertion when a hunk changed shape. Review the
  diff afterwards, especially the older-history guard.

Upgrade checks in the combined app (standard sidebar, not project folders):

- A thread waiting on you appears once, at the very top, above Pinned. Answer it and
  check that it returns to the exact place it left, with its group intact.
- A thread that is both working and waiting shows only in Needs input.
- A thread with a ready plan stays in its place with its Plan Ready label.
- Waiting threads list flat, newest send first, each with its project icon.
- The heading shows a count and collapses; collapsed, only the open thread's row
  stays. The section disappears when nothing waits.
- Dragging a Needs input row only drops it as chat context; nothing can be dropped
  into the section or onto its heading.

## Behavior

| Behavior                                                                                                                                                                                                                                                                      | Why                                                                                                                                                                                                       | Decision ID                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Threads waiting on Thomas list in a Needs input section at the very top of the sidebar, above Pinned.                                                                                                                                                                         | Thomas wanted a section that always sits at the very top and behaves like Working.                                                                                                                        | none recorded (preference mem_qgxygxvehrpd)                           |
| A thread counts as waiting when it has a pending approval, a pending question, a subagent request or a pending guest message. A ready plan does not count: it stays in its place with its Plan Ready label.                                                                   | The server keeps any unused proposal actionable, so abandoned plans would pile up here, and a plan could arrive while background work still held the thread. Easy to add back if Thomas wants plans here. | dec_7tjdxjpzbiox (agent call)                                         |
| A waiting thread keeps its place in Pinned, its group or Active while it waits, and returns there once answered. The rows around it do not move.                                                                                                                              | Thomas asked for a section that behaves like Working, and the Working shelf returns a thread to the slot it left.                                                                                         | none recorded (preference mem_qgxygxvehrpd; follows dec_gwfufgoovyha) |
| Needs input takes precedence over Working: a thread that is working and waiting lists only in Needs input.                                                                                                                                                                    | not recorded                                                                                                                                                                                              | none recorded                                                         |
| Snoozed and settled threads stay in their shelves even when they wait.                                                                                                                                                                                                        | not recorded                                                                                                                                                                                              | none recorded                                                         |
| Rows list flat, newest send first, with no thread-group headings. Each row shows its own project icon.                                                                                                                                                                        | A waiting thread is answered on its own, so its group adds nothing there.                                                                                                                                 | none recorded (preference mem_c2kwwduifbjt)                           |
| The section appears only while at least one thread waits. Its heading reads "Needs input" with a count and collapses. The open or closed state is saved per device (`t3code:sidebar:needs-input-expanded`, open by default). Collapsed, it still lists the open thread's row. | not recorded                                                                                                                                                                                              | none recorded                                                         |
| Rows draw as full cards, like Pinned, Active and Working.                                                                                                                                                                                                                     | not recorded                                                                                                                                                                                              | none recorded                                                         |
| The section takes no drops, its heading included. Its rows drag out only as chat context and then stay where they are.                                                                                                                                                        | Added after the Sol review; the reason beyond that is not recorded.                                                                                                                                       | none recorded (finding mem_lwcdyy522zmp)                              |
| The section is off in the project-folder layout.                                                                                                                                                                                                                              | not recorded. The Working shelf is off there too because "folders already separate the work" (code comment).                                                                                              | none recorded                                                         |
| The section is always on: a constant (`NEEDS_INPUT_SECTION_ENABLED`), not a setting. It does not depend on the Working shelf setting.                                                                                                                                         | not recorded                                                                                                                                                                                              | none recorded                                                         |

## Key files

- `packages/client-runtime/src/state/threadList.ts`: `isThreadAwaitingUser`, the
  `needsInput` section, precedence in `resolveThreadListSection`, and the place-keeping
  in `partitionThreadList`.
- `apps/web/src/components/Sidebar.tsx`: `NEEDS_INPUT_SECTION_ENABLED`, the expanded
  key, the list order (header and rows before `pinned-header`), the optimistic-drop
  section, context-only drags and the section header.
- `apps/web/src/components/Sidebar.logic.ts`: `needs-input-header` marker and drop
  rules (`resolveSidebarDropTarget`, `resolveSidebarDropVerb`, `planSidebarThreadDrop`).
- `apps/web/src/components/Sidebar.drag.ts`: keeps Needs input rows in place in the
  drag projection and sizes them as cards.
- `apps/web/src/components/sidebar/SidebarThreadGroup.tsx`: no group outlines in Needs
  input.
- `apps/web/src/components/sidebar/SidebarListMarkers.tsx`: the `needs-input` shelf
  header.
- Tests: `packages/client-runtime/src/state/threadList.test.ts`,
  `apps/web/src/components/Sidebar.logic.test.ts`.

## Constraints shared with the rest of the fork

- English-only strings; the translation catalogs stay untouched and the i18n step of
  `check:changed` is the accepted failure. (dec_a5lwoosesmiv)
- Needs input counts approvals, questions, subagent requests and guest messages only.
  (dec_7tjdxjpzbiox)
- The Working shelf patch is kept on every nightly, and this branch stacks on it.
  (dec_gwfufgoovyha)

## Ports

Conflicts that needed judgment when the feature moved to a new nightly (`fork/dry-run.sh` prints these).

- **6288** (2026-12-15), `threadList.ts` `activePlaces`: same spot as working-shelf-slots. Kept upstream's flat folder sort and this branch's `[...active, ...activeWorking]` in the order-key sort.
- **6431** (2026-12-18), `Sidebar.tsx`: upstream reuses the partition's cached `searchableThreads` unless a drop is pending. The pending-drop list starts with `needsInputThreads`, like the partition's.
