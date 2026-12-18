import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { previewThreads } from "../threadRowPreviewThreads.ts";
import { partitionThreadList } from "./threadList.ts";

function shell(id: string, snoozedUntil: string | null): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });
});

const NOW = "2026-06-02T00:00:00.000Z";
const [base] = previewThreads({
  environmentId: EnvironmentId.make("environment-1"),
  providerInstanceId: ProviderInstanceId.make("codex"),
  now: Date.parse(NOW),
  random: null,
}).map((sample) => sample.thread);

type Thread = typeof base & {};

function thread(id: string, input: Partial<Thread> = {}): Thread {
  return {
    ...base!,
    id: ThreadId.make(id),
    createdAt: "2026-06-01T08:00:00.000Z",
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    activeOrderAt: null,
    settledOverride: null,
    snoozedAt: null,
    snoozedUntil: null,
    archivedAt: null,
    group: null,
    ...input,
  };
}

const pinnedAt = "2026-06-01T12:00:00.000Z";

function partition(threads: readonly Thread[], working: readonly string[]) {
  const result = partitionThreadList({
    threads,
    now: NOW,
    workingShelfEnabled: true,
    workingIncludesPinnedAndGrouped: true,
    isWorking: (candidate) => working.includes(candidate.id),
  });
  const ids = (list: readonly Thread[]) => list.map((entry) => entry.id as string);
  return {
    pinned: ids(result.pinnedThreads),
    active: ids(result.activeThreads),
    working: ids(result.workingThreads),
  };
}

describe("partitionThreadList with pinned and grouped threads in Working", () => {
  // Pin keys: a pinned thread sits between the group's first two members.
  const group = { id: "group", name: "Group" };
  const first = thread("first", { pinnedAt, pinOrderKey: "a" });
  const origin = thread("origin", { pinnedAt, pinOrderKey: "c", group });
  const between = thread("between", { pinnedAt, pinOrderKey: "e" });
  const child = thread("child", {
    pinnedAt,
    pinOrderKey: "g",
    group,
    createdAt: "2026-06-01T09:00:00.000Z",
  });
  const joined = thread("joined", { group, createdAt: "2026-06-01T10:00:00.000Z" });
  const threads = [between, joined, child, first, origin];

  it("moves only the working member of a pinned group and keeps the group's place", () => {
    expect(partition(threads, []).pinned).toEqual([
      "first",
      "origin",
      "child",
      "joined",
      "between",
    ]);
    expect(partition(threads, ["origin"])).toEqual({
      pinned: ["first", "child", "joined", "between"],
      active: [],
      working: ["origin"],
    });
    // With every pinned member away, the unpinned member still holds the group's place.
    expect(partition(threads, ["origin", "child"]).pinned).toEqual(["first", "joined", "between"]);
  });

  it("moves pinned threads and Active group members to Working and back to their places", () => {
    const team = { id: "team", name: "Team" };
    const lead = thread("lead", { group: team, createdAt: "2026-06-01T09:00:00.000Z" });
    const helper = thread("helper", { group: team, createdAt: "2026-06-01T10:00:00.000Z" });
    const newer = thread("newer", { createdAt: "2026-06-01T09:30:00.000Z" });
    const older = thread("older", { createdAt: "2026-06-01T07:00:00.000Z" });
    const list = [older, helper, newer, lead, ...threads];
    // Active lists its groups first.
    expect(partition(list, []).active).toEqual(["lead", "helper", "newer", "older"]);
    expect(partition(list, ["lead", "first"])).toEqual({
      pinned: ["origin", "child", "joined", "between"],
      active: ["helper", "newer", "older"],
      working: ["lead", "first"],
    });
  });

  it("keeps a pinned group in place when its unpinned member works, also without pin keys", () => {
    const crew = { id: "crew", name: "Crew" };
    const keyless = (id: string, createdAt: string, input: Partial<Thread> = {}) =>
      thread(id, { createdAt, ...input });
    const list = [
      keyless("pinnedMember", "2026-06-01T10:00:00.000Z", { pinnedAt, group: crew }),
      keyless("unpinnedMember", "2026-06-01T08:00:00.000Z", { group: crew }),
      keyless("standalone", "2026-06-01T09:00:00.000Z", { pinnedAt }),
    ];
    // Keyless pins list newest first; the group takes its oldest member's place.
    expect(partition(list, []).pinned).toEqual(["standalone", "unpinnedMember", "pinnedMember"]);
    expect(partition(list, ["unpinnedMember"])).toEqual({
      pinned: ["standalone", "pinnedMember"],
      active: [],
      working: ["unpinnedMember"],
    });
  });
});
