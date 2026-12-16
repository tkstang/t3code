# New-thread picker

Branch `tkstang/new-thread-picker-<nightly>`, cut from the combined `tkstang/custom-<nightly>`
because it builds on Spaces (`fork/features/spaces.md`). Edits in upstream files are marked
`custom: … (tkstang/new-thread-picker)`. A new thread's composer picks its thread group first,
says which Spaces the thread will list in, and starts its project picker in the held Space.

> **Before changing anything here:** if a change would reverse or weaken a decision below,
> stop and ask Thomas. When they agree, record the new decision in the `custom-t3` Meta and
> update this page in the same change.

Nothing new is stored. The group is upstream's draft `group` (the same field "New thread in
group" sets), which the thread launch carries and a machine with Thread groups off ignores.
Adding a project to a Space uses the Spaces store's own `toggleMember`.

## Base and upgrade

Rebase onto each nightly's combined branch, after Spaces. Upstream files this branch edits,
where a nightly can conflict:

- `apps/web/src/components/BranchToolbar.tsx`: one import and one line at the start of the
  composer context strip.
- `apps/web/src/components/chat/DraftHeroHeadline.tsx`: imports, the "Lands in" line under
  the headline, and in the project picker the scope hook, a scope filter after the search
  filter, `initialSelectedIndex` read from the filtered list (identical upstream with no
  search), and the scope toggle under the search field.
- `apps/web/src/components/chat/DraftHeroHeadline.browser.test.tsx`: two appended cases.

Upgrade checks in the combined app:

- With Labs → Thread groups on, a new thread's composer strip starts with a Group control
  ("No group" or the group's name). Off, the control is gone.
- Under the headline, "Lands in: …" names the Spaces the thread would list in, and changes
  as the group or project changes. With no Spaces at all, the line is hidden.
- Hold a Space with projects, open a new thread's project picker: it lists that Space's
  projects (and the draft's own). Show all projects lists the rest without closing the
  picker; reopening starts scoped again.
- Hold a Space the thread would miss: "Not in _Space_." with **Add _project_ to _Space_**.
  Clicking it adds the project; the hint goes and "Lands in" names the Space.

## Behavior

| Behavior                                                                                                                                                                                                                                                                                                                                                                   | Why                                                                                               | Decision           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------ |
| The Group control comes first in the new thread's composer strip, before the machine and workspace controls: "No group", then every group of a loaded, unarchived thread by name. It shows only for a draft whose machine has Thread groups on. Choosing one sets the draft's group in place, so the workspace and model chosen so far stay.                               | Thomas chose group-first: the group, not only the project, decides which Space a thread lands in. | Thomas, 2026-12-14 |
| "Lands in: _Space_, _Space_" lists the Spaces whose own view would list the thread, in Space order, by the sidebar's membership rules (a project, group or single-thread member; Unspaced only when none is claimed). With no Space listing it, and no Unspaced Space, it reads "Lands in: Unspaced". The group counts only while Thread groups is on, as the launch does. | Thomas wants to see where a new thread ends up before sending it.                                 | Thomas, 2026-12-14 |
| While a real Space is held (not All, Unspaced or Automations), the project picker starts with that Space's loaded projects plus the draft's own. A row under the search switches to all projects and back; closing the picker resets it. A Space with no loaded project (groups only) lists every project.                                                                 | Starting in the held Space matches what Thomas is working on, with one obvious way out.           | Thomas, 2026-12-14 |
| When the thread would not list in the held Space, a hint offers **Add _project_ to _Space_** and, since single threads can join a Space, **Add this thread**, which lists only this thread there. Nothing else changes the held Space or the group.                                                                                                                        | Only an explicit, visible membership edit; the held Space never changes silently.                 | Thomas, 2026-12-14 |
| Opening the new thread still reveals it in the held Space as Spaces does today.                                                                                                                                                                                                                                                                                            | The "Lands in" line already says where it really belongs.                                         | Thomas, 2026-12-14 |

Single threads in a Space (`tkstang/space-threads`, see `spaces.md`): the draft's thread id is the
sent thread's, so "Lands in" counts a Space that lists the draft directly, and an **Add to Space**
menu on the "Lands in" line checks the Spaces that list it (Thomas, 2026-12-14).

## Key files

All under `apps/web/src/components/`:

- `chat/newThreadPicker/newThreadPicker.logic.ts`: where a thread lands, the held-Space hint
  and the picker's Space scope.
- `chat/newThreadPicker/NewThreadSpaces.tsx`: the Group control, the "Lands in" line with its
  hint, and the picker's scope toggle.
- `chat/newThreadPicker/useHeldSpacePickerScope.ts`: the held Space and the Show all state.
- `sidebar/spaces/sidebarSpaces.logic.ts`: `resolveSpaceRowMembership`, shared with the Space
  bar's needs-input badges so both read membership the same way.

## Constraints shared with the rest of the fork

- English-only strings; the translation catalogs stay untouched. (dec_a5lwoosesmiv)
- Spaces stay device-local; this feature reads them and writes only through the Spaces store.
