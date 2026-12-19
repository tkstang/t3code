# Every Space

Branch `tkstang/every-space-<nightly>`, stacked on `tkstang/space-window-<nightly>`. Code is
marked `tkstang/every-space`. Decisions live in the `custom-t3` Meta (`dec_…` IDs below); read
them with `metas orient custom-t3 --part decisions`.

> **Before changing anything here:** if a change would reverse or weaken a decision below, stop
> and ask Thomas. When he agrees, record the new decision in `custom-t3` with `replaces` and
> update this page in the same change.

## Behavior

| Behavior                                                                                                                                                                                                                                                                                                                | Decision         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Two switches, **Needs input from all Spaces** and **Working from all Spaces**, both off by default. They sit in the sidebar's Filters menu under **Every Space** and in Settings → Custom T3 → Sidebar. Either one lights the Filters dot.                                                                              | dec_6yiyupqd5vd2 |
| With a switch on, that section lists the held Space's rows first, then the rows other Spaces list in the same section, under an **Other Spaces** label. Those rows are grouped by the first Space (in Space order) that lists them, rows in no Space last, newest send first within each. Rows look like any other row. | dec_dhgvtqylbfpd |
| The filters still apply: hidden rules, hidden projects and threads, and the Automations Space (it still lists only automations). Search is unchanged.                                                                                                                                                                   | dec_6yiyupqd5vd2 |
| Applies in Space windows too. Not in the folder layout, which has no Needs Input or Working.                                                                                                                                                                                                                            | none recorded    |
| A row from another Space can't be dragged, and the open thread a Space leaves out stays in its own visitor slot instead of listing twice.                                                                                                                                                                               | none recorded    |

## How it works

`useSidebarThreads` in `Sidebar.tsx` partitions the held Space as before, then appends rows
from the every-Space partition the status strip already computes (`appendEverySpaceRows` in
`sidebarSpaces.logic.ts`). It skips rows the held Space lists in any section and rows the
filters hide (`filteredInSpace` from `useSidebarInboxThreads`). The list puts the
`needs-input-elsewhere` or `working-elsewhere` marker before the first such row. Both
switches are stored with the other filters under `t3code:custom:sidebar-spaces:v1`.

## Known gaps

- With the held Space narrowed from the header dropdown, its narrowed-out rows list under
  Other Spaces, ahead of other Spaces' rows.
- A handoff source the held Space lists can show alongside its continuation from another
  Space when the continuation needs input or works.
