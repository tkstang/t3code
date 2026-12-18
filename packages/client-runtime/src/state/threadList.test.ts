import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { previewThreads } from "../threadRowPreviewThreads.ts";
import { isThreadAwaitingUser, partitionThreadList } from "./threadList.ts";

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

describe("partitionThreadList with a Needs Input section", () => {
  const group = { id: "group", name: "Group" };
  const lead = thread("lead", { pinnedAt, pinOrderKey: "a", group });
  const member = thread("member", { group, createdAt: "2026-06-01T09:00:00.000Z" });
  const loose = thread("loose", { pinnedAt, pinOrderKey: "c" });
  const activeA = thread("activeA", { activeOrderKey: "a" });
  const activeB = thread("activeB", { activeOrderKey: "b" });
  const threads = [activeB, loose, member, lead, activeA];

  function sections(list: readonly Thread[], awaiting: readonly string[], working: string[] = []) {
    const result = partitionThreadList({
      threads: list,
      now: NOW,
      workingShelfEnabled: true,
      workingIncludesPinnedAndGrouped: true,
      needsInputEnabled: true,
      isWorking: (candidate) => working.includes(candidate.id),
      isAwaitingUser: (candidate) => awaiting.includes(candidate.id),
    });
    const ids = (entries: readonly Thread[]) => entries.map((entry) => entry.id as string);
    return {
      needsInput: ids(result.needsInputThreads),
      pinned: ids(result.pinnedThreads),
      active: ids(result.activeThreads),
      working: ids(result.workingThreads),
      pinnedPlaces: ids(result.pinnedPlaces),
      activePlaces: ids(result.activePlaces),
    };
  }

  it("lifts only the waiting thread to the top and returns it to its exact place", () => {
    const before = sections(threads, []);
    expect(before).toEqual({
      needsInput: [],
      pinned: ["lead", "member", "loose"],
      active: ["activeA", "activeB"],
      working: [],
      pinnedPlaces: ["lead", "member", "loose"],
      activePlaces: ["activeA", "activeB"],
    });
    // A pinned group's member, a pinned thread and an Active thread all wait at once. Each keeps
    // its place, so drag keys around it stay put.
    expect(sections(threads, ["member", "loose", "activeA"])).toEqual({
      needsInput: expect.arrayContaining(["member", "loose", "activeA"]),
      pinned: ["lead"],
      active: ["activeB"],
      working: [],
      pinnedPlaces: ["lead", "member", "loose"],
      activePlaces: ["activeA", "activeB"],
    });
    expect(sections(threads, [])).toEqual(before);
  });

  it("takes precedence over Working and leaves snoozed and settled threads parked", () => {
    const snoozed = thread("snoozed", {
      snoozedAt: pinnedAt,
      snoozedUntil: "2026-07-01T00:00:00.000Z",
    });
    const settled = thread("settled", { settledOverride: "settled" });
    const result = sections(
      [...threads, snoozed, settled],
      ["lead", "snoozed", "settled"],
      ["lead"],
    );
    expect(result.needsInput).toEqual(["lead"]);
    expect(result.working).toEqual([]);
    expect(result.pinned).toEqual(["member", "loose"]);
  });

  it("lists waiting threads flat by latest send, not gathered by group", () => {
    const crew = { id: "crew", name: "Crew" };
    const sentAt = (time: string) => ({
      latestUserAuthoredMessageAt: `2026-06-01T${time}:00.000Z`,
    });
    const list = [
      thread("crewOld", { group: crew, ...sentAt("09:00") }),
      thread("solo", sentAt("10:00")),
      thread("crewNew", { group: crew, ...sentAt("11:00") }),
    ];
    expect(sections(list, ["crewOld", "solo", "crewNew"]).needsInput).toEqual([
      "crewNew",
      "solo",
      "crewOld",
    ]);
  });

  it("is off unless enabled", () => {
    const result = partitionThreadList({
      threads,
      now: NOW,
      isAwaitingUser: () => true,
    });
    expect(result.needsInputThreads).toEqual([]);
    expect(result.pinnedThreads.map((entry) => entry.id as string)).toEqual([
      "lead",
      "member",
      "loose",
    ]);
  });
});

describe("isThreadAwaitingUser", () => {
  const settledRun = { ...base!.latestRun!, status: "completed" as const };

  it("counts approvals, questions, subagent and guest requests", () => {
    expect(isThreadAwaitingUser(thread("a", { hasPendingApprovals: true }))).toBe(true);
    expect(isThreadAwaitingUser(thread("b", { hasPendingUserInput: true }))).toBe(true);
    expect(isThreadAwaitingUser(thread("c", { pendingSubagentRequest: "approval" }))).toBe(true);
    expect(isThreadAwaitingUser(thread("d", { pendingGuestMessageCount: 1 }))).toBe(true);
  });

  it("leaves a ready plan in its place", () => {
    const plan = { interactionMode: "plan" as const, hasActionableProposedPlan: true };
    expect(isThreadAwaitingUser(thread("p", { ...plan, latestRun: settledRun }))).toBe(false);
  });
});
