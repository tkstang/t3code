#!/usr/bin/env python3
"""Resolve the recurring Sidebar.tsx conflict when merging the spaces branch onto
the needs-input branch (custom T3 integration). Run from the integration worktree root
after the merge stops on the conflict. Keeps both edits: Spaces wraps
partitionSidebarThreads in hideSidebarInboxRows; Needs Input passes needsInputEnabled and
returns pinnedPlaces/activePlaces. Fails loudly if the hunks have changed shape."""
import re

p = "apps/web/src/components/Sidebar.tsx"
s = open(p).read()
END = re.search(r">>>>>>> tkstang/spaces[^\n]*\n", s).group()
a = s.index("<<<<<<< HEAD\n  const partition = partitionSidebarThreads({")
b = s.index(END, a) + len(END)
seg = s[a:b]
assert "needsInputEnabled" in seg and "hideSidebarInboxRows" in seg, "hunk 1 changed shape"
s = s[:a] + '''  // custom: hidden rows leave after partitioning, so observation and counts see them (tkstang/spaces-poc).
  const partition = hideSidebarInboxRows(
    partitionSidebarThreads({
      threads,
      scopedProjectKeys,
      delegatedUnderParent,
      serverConfigs,
      connectedEnvironmentIds,
      optimisticDrop,
      workingShelfEnabled,
      needsInputEnabled,
      sortActiveBySend: folderGroups !== null,
      clockKey: `${nowMinute}:${snoozeWakeClock}:${inboxReturnsVersion}`,
    }),
    input.inboxHiding,
    threadShellKey,
  );
''' + s[b:]
a = s.index("<<<<<<< HEAD\n    activeBaseKeysById,")
b = s.index(END, a) + len(END)
assert "hiddenInboxCount" in s[a:b], "hunk 2 changed shape"
s = s[:a] + "    activeBaseKeysById,\n    pinnedPlaces,\n    activePlaces,\n    hiddenInboxCount: hiddenAutomationCount,\n" + s[b:]
# The empty-list guard also keeps the shelf reachable for groups with only older members.
if "<<<<<<< HEAD\n      needsInputThreads.length +" in s:
    a = s.index("<<<<<<< HEAD\n      needsInputThreads.length +")
    b = s.index(END, a) + len(END)
    assert re.fullmatch(
        r"<<<<<<< HEAD\n      needsInputThreads.length \+\n        pinnedThreads.length \+\n"
        r"(?:\|{7} [^\n]+\n      pinnedThreads.length \+\n)?"
        r"=======\n      !checkOlder &&\n      pinnedThreads.length \+\n" + re.escape(END),
        s[a:b],
    ), "empty-list guard changed shape"
    s = s[:a] + "      !checkOlder &&\n      needsInputThreads.length +\n        pinnedThreads.length +\n" + s[b:]
assert "<<<<<<<" not in s and ">>>>>>>" not in s, "unexpected extra conflict hunks"
open(p, "w").write(s)
print("resolved", p)
