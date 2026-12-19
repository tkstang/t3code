import { describe, expect, it } from "vite-plus/test";

import { getActivity, holdsWindow } from "./activity.logic";
import { ReadBackGate } from "./gate.logic";
import type { VoiceActRequest } from "./intents.logic";
import { HandleTable } from "./handles.logic";
import { findThreads, getAttention, getThreadStatus } from "./readTools.logic";
import { createToolHost } from "./toolHost.logic";
import type {
  VoiceMachine,
  VoiceReads,
  VoiceThreadItem,
  VoiceThreadState,
} from "./voiceReads.logic";

const NOW = Date.parse("2026-12-18T17:00:00Z");
const LA = "America/Los_Angeles";

const machines: VoiceMachine[] = [
  { environmentId: "studio", label: "Studio", connected: true, expectedOffline: false },
  { environmentId: "server", label: "Server", connected: true, expectedOffline: false },
  { environmentId: "laptop", label: "Laptop", connected: false, expectedOffline: false },
  { environmentId: "dev", label: "Dev", connected: false, expectedOffline: true },
];

function item(
  threadId: string,
  overrides: Partial<VoiceThreadItem> & Pick<VoiceThreadItem, "title" | "kind">,
): VoiceThreadItem {
  const environmentId = overrides.environmentId ?? "studio";
  return {
    key: `${environmentId}:${threadId}`,
    environmentId,
    threadId,
    machine: environmentId === "server" ? "Server" : "Studio",
    createdAt: "2026-12-17T10:00:00Z",
    updatedAt: "2026-12-18T15:00:00Z",
    ...overrides,
  };
}

const EMPTY_STATE: VoiceThreadState = { messages: [], runs: [], questions: [], items: [] };

function fakeReads(
  items: VoiceThreadItem[],
  options: {
    readonly states?: Record<string, VoiceThreadState | "thread-unavailable">;
    readonly search?: Record<string, readonly string[] | "unavailable">;
  } = {},
): VoiceReads & { readonly searched: string[] } {
  const searched: string[] = [];
  return {
    searched,
    items: () => items,
    machines: () => machines,
    read: async (_environmentId, threadId) => options.states?.[threadId] ?? EMPTY_STATE,
    search: async (environmentId, query) => {
      searched.push(`${environmentId}:${query}`);
      const result = options.search?.[environmentId] ?? [];
      return result === "unavailable" ? result : result.map((threadId) => ({ threadId }));
    },
  };
}

describe("get_attention", () => {
  it("lists needs-you then stopped threads up to the limit, and names an unreachable machine", () => {
    const reads = fakeReads([
      item("a", { title: "Retry webhooks", kind: "input", since: "2026-12-18T14:00:00Z" }),
      item("b", { title: "Grok bot", kind: "approval", since: "2026-12-18T12:00:00Z" }),
      item("c", { title: "Build broke", kind: "failed" }),
      item("d", { title: "Index vault", kind: "working" }),
      item("e", { title: "Done thing", kind: "finished" }),
    ]);
    const result = getAttention({ limit: 2 }, reads, new HandleTable());
    expect(result).toMatchObject({
      // The longest wait first.
      needsYou: [{ title: "Grok bot", handle: "t1" }, { title: "Retry webhooks" }],
      blocked: [],
      counts: { needsYou: 2, blocked: 1, finished: 1, working: 1 },
      coverage: "partial",
      // A machine that is normally off isn't named.
      coverageSentence: "Coverage is partial: couldn't reach Laptop.",
    });
    expect(getAttention({ limit: 0 }, reads, new HandleTable())).toEqual({
      error: "input-invalid",
    });
    expect(getAttention({ other: 1 }, reads, new HandleTable())).toEqual({
      error: "input-invalid",
    });
  });
});

describe("find_threads", () => {
  const items = [
    item("a", { title: "Retry webhook deliveries", kind: "input", environmentId: "server" }),
    item("b", { title: "Webhook docs", kind: "quiet" }),
    item("c", { title: "Index the vault", kind: "working" }),
  ];

  it("ranks title words first, then message matches, and flags a tie", async () => {
    const tie = await findThreads(
      { description: "the webhook one" },
      fakeReads(items),
      new HandleTable(),
    );
    expect(tie).toMatchObject({
      ambiguous: true,
      // Same overlap: the one waiting on Thomas first.
      candidates: [{ title: "Retry webhook deliveries" }, { title: "Webhook docs" }],
    });
    const byMessage = await findThreads(
      { description: "backlinks", limit: 1 },
      fakeReads(items, { search: { studio: ["c"] } }),
      new HandleTable(),
    );
    expect(byMessage).toMatchObject({
      ambiguous: false,
      candidates: [{ title: "Index the vault" }],
    });
  });

  it("searches each connected machine once, and says which couldn't be searched", async () => {
    const reads = fakeReads(items, { search: { server: "unavailable" } });
    const result = await findThreads({ description: "vault" }, reads, new HandleTable());
    expect(reads.searched).toEqual(["studio:vault", "server:vault"]);
    expect(result).toMatchObject({
      candidates: [{ title: "Index the vault" }],
      coverageSentence: "Messages on Server couldn't be searched.",
    });
    const short = fakeReads(items);
    await findThreads({ description: "ui" }, short, new HandleTable());
    expect(short.searched).toEqual([]);
  });
});

describe("get_thread_status", () => {
  const question: VoiceThreadState = {
    ...EMPTY_STATE,
    messages: [
      { role: "user", at: "2026-12-18T10:00:00Z", text: "first" },
      { role: "assistant", at: "2026-12-18T10:01:00Z", text: "second" },
      { role: "user", at: "2026-12-18T10:02:00Z", text: "third" },
      { role: "assistant", at: "2026-12-18T10:03:00Z", text: "Use token=abc123secret here" },
    ],
    pending: {
      kind: "question",
      requestId: "req-1",
      answerable: true,
      questions: [
        {
          id: "backoff",
          header: "Backoff",
          required: true,
          text: "Which backoff?",
          options: [{ label: "Exponential", description: "5 tries" }],
          multiSelect: false,
          allowFreeText: true,
        },
      ],
    },
  };

  it("gives the question, its options and the last three messages, redacted", async () => {
    const handles = new HandleTable();
    const reads = fakeReads([item("a", { title: "Retry webhooks", kind: "input" })], {
      states: { a: question },
    });
    await findThreads({ description: "webhooks" }, reads, handles);
    const result = await getThreadStatus({ thread: "t1" }, reads, handles);
    expect(result).toMatchObject({
      thread: { title: "Retry webhooks", status: "input" },
      pending: {
        kind: "question",
        questions: [{ text: "Which backoff?", options: [{ label: "Exponential" }] }],
      },
    });
    expect("excerpts" in result && result.excerpts.map((entry) => entry.text)).toEqual([
      "second",
      "third",
      "Use token=••• here",
    ]);
  });

  it("refuses a handle this session didn't issue, and says when the read failed", async () => {
    const handles = new HandleTable();
    const reads = fakeReads([item("a", { title: "Retry webhooks", kind: "approval" })], {
      states: { a: "thread-unavailable" },
    });
    expect(await getThreadStatus({ thread: "t1" }, reads, handles)).toEqual({
      error: "thread-not-found",
    });
    expect(await getThreadStatus({ thread: "a" }, reads, handles)).toEqual({
      error: "input-invalid",
    });
    handles.handle("studio:a");
    expect(await getThreadStatus({}, reads, handles, "t1")).toMatchObject({
      pending: { kind: "needs-you-in-app" },
      excerpts: [],
      excerptsUnavailable: "thread-unavailable",
    });
  });
});

describe("get_activity", () => {
  const busy: VoiceThreadState = {
    messages: [
      { role: "user", at: "2026-12-18T01:00:00Z", text: "old prompt" },
      { role: "assistant", at: "2026-12-18T05:00:00Z", text: "Overnight answer" },
    ],
    runs: [{ ordinal: 1, userMessageId: "m1", completedAt: "2026-12-18T05:00:00Z" }],
    questions: [{ createdAt: "2026-12-18T04:00:00Z", resolvedAt: "2026-12-18T06:00:00Z" }],
    items: [
      { type: "user_message", at: "2026-12-17T20:00:00Z", messageId: "m1", collapsed: false },
      { type: "command_execution", at: "2026-12-18T04:30:00Z", collapsed: false },
    ],
  };

  it("counts only entries inside the local-time window, and names every gap", async () => {
    const reads = fakeReads(
      [
        item("a", { title: "Overnight work", kind: "finished" }),
        item("b", { title: "Unreadable", kind: "quiet", environmentId: "server" }),
        item("c", { title: "Stale", kind: "quiet", updatedAt: "2026-12-10T00:00:00Z" }),
      ],
      { states: { a: busy, b: "thread-unavailable" } },
    );
    // Overnight in Los Angeles: 19:00 on the 17th to 08:00 on the 18th (03:00 to 16:00 UTC).
    const result = await getActivity(
      { window: { preset: "overnight" } },
      reads,
      new HandleTable(),
      {
        now: NOW,
        timeZone: LA,
      },
    );
    expect(result).toMatchObject({
      window: { words: "7 PM yesterday to 8 AM" },
      threads: [
        {
          title: "Overnight work",
          counts: {
            messages: 1,
            runsCompleted: 1,
            questionsAsked: 1,
            questionsAnswered: 1,
            toolCalls: 1,
          },
          excerpts: [{ text: "Overnight answer" }],
        },
      ],
      coverage: "partial",
      coverageSentence: "This recap is partial: couldn't reach Laptop; 1 thread couldn't be read.",
    });
    expect(
      await getActivity({ window: { hours: 99 } }, reads, new HandleTable(), {
        now: NOW,
        timeZone: LA,
      }),
    ).toEqual({ error: "input-invalid" });
  });

  it("holds a window only when the turn items show it, never past a collapsed group", () => {
    const from = Date.parse("2026-12-18T03:00:00Z");
    expect(holdsWindow(busy, from)).toBe(true);
    expect(
      holdsWindow(
        {
          ...busy,
          runs: [{ ordinal: 2, userMessageId: "m2" }],
          items: [{ type: "command_execution", at: "2026-12-18T04:30:00Z", collapsed: false }],
        },
        from,
      ),
    ).toBe(false);
    expect(
      holdsWindow(
        { ...busy, items: [{ type: "user_message", at: "2026-12-17T20:00:00Z", collapsed: true }] },
        from,
      ),
    ).toBe(false);
    expect(holdsWindow(EMPTY_STATE, from)).toBe(true);
  });
});

describe("the tool host", () => {
  it("narrows to a thread with focus_thread, then reads it without naming it again", async () => {
    const focused: string[] = [];
    const handles = new HandleTable();
    const host = createToolHost({
      reads: fakeReads([item("a", { title: "Retry webhooks", kind: "input" })]),
      handles,
      timeZone: () => LA,
      focused: (key) => focused.push(key),
    });
    expect(host.definitions().map((tool) => tool.name)).toContain("focus_thread");
    await host.call("find_threads", JSON.stringify({ description: "webhooks" }));
    expect(await host.call("focus_thread", '{"thread":"t1"}')).toMatchObject({
      focused: { handle: "t1", title: "Retry webhooks" },
    });
    expect(focused).toEqual(["studio:a"]);
    expect(await host.call("get_thread_status", "")).toMatchObject({
      thread: { title: "Retry webhooks" },
    });
    expect(await host.call("get_thread_status", "{not json")).toEqual({ error: "input-invalid" });
  });

  it("offers a single-thread session only its thread's reads, with the thread as t1", async () => {
    const handles = new HandleTable();
    const host = createToolHost({
      reads: fakeReads([item("a", { title: "Retry webhooks", kind: "input" })]),
      handles,
      thread: { key: "studio:a", title: "Retry webhooks" },
      timeZone: () => LA,
    });
    expect(host.definitions().map((tool) => tool.name)).toEqual([
      "get_thread_status",
      "get_activity",
    ]);
    expect(host.instructions()).toContain('"Retry webhooks" (t1)');
    expect(await host.call("get_attention", "")).toEqual({ error: "tool-not-found" });
    expect(await host.call("get_thread_status", "")).toMatchObject({
      thread: { handle: "t1", title: "Retry webhooks" },
    });
  });

  it("proposes through the gate when acting, and undoes only when Thomas's own words ask", async () => {
    let turn: { id: string; text: string; mayBeEcho?: boolean } | undefined = {
      id: "u1",
      text: "settle the webhook one",
    };
    const submitted: VoiceActRequest[] = [];
    const gate = new ReadBackGate<VoiceActRequest>({
      submitConfirmed: async (request) => {
        submitted.push(request);
        return { ok: true, kind: request.kind };
      },
    });
    const handles = new HandleTable();
    const host = createToolHost({
      reads: fakeReads([item("a", { title: "Retry webhooks", kind: "input" })]),
      handles,
      timeZone: () => LA,
      acting: {
        gate,
        undo: async () => ({ undone: "settle", sent: true }),
        lastUserTurn: async () => turn,
        launchTarget: async () => ({ code: "machine-not-found" }),
        skills: () => [],
      },
    });
    expect(host.definitions().map((tool) => tool.name)).toContain("propose_action");
    expect(host.instructions()).toContain("say its readBack exactly");
    await host.call("find_threads", JSON.stringify({ description: "webhooks" }));
    expect(
      await host.call("propose_action", JSON.stringify({ action: "settle", thread: "t1" })),
    ).toEqual({ proposal: "p1", readBack: "Settle Retry webhooks, on Studio. Okay to proceed?" });
    expect(await host.call("cancel_last_action", "")).toEqual({ error: "read-back-open" });
    expect(submitted).toEqual([]);
    gate.cancel();
    expect(await host.call("cancel_last_action", "")).toEqual({ error: "undo-not-asked" });
    turn = { id: "u2", text: "Don't undo that." };
    expect(await host.call("cancel_last_action", "")).toEqual({ error: "undo-not-asked" });
    turn = { id: "u4", text: "Undo that.", mayBeEcho: true };
    expect(await host.call("cancel_last_action", "")).toEqual({ error: "undo-not-asked" });
    turn = { id: "u3", text: "Actually, undo that, please." };
    expect(await host.call("cancel_last_action", "")).toEqual({ undone: "settle", sent: true });
    // One turn undoes once.
    expect(await host.call("cancel_last_action", "")).toEqual({ error: "undo-not-asked" });
  });

  it("refuses an undo when a read-back opened while it waited for Thomas's words", async () => {
    const gate = new ReadBackGate<VoiceActRequest>({
      submitConfirmed: async (request) => ({ ok: true, kind: request.kind }),
    });
    let undone = 0;
    let release!: () => void;
    const words = new Promise<void>((resolve) => (release = resolve));
    const host = createToolHost({
      reads: fakeReads([item("a", { title: "Retry webhooks", kind: "input" })]),
      handles: new HandleTable(),
      timeZone: () => LA,
      acting: {
        gate,
        undo: async () => {
          undone += 1;
          return { undone: "settle", sent: true };
        },
        lastUserTurn: async (waitMs) => {
          if (waitMs !== 0) await words;
          return { id: "u1", text: "cancel that" };
        },
        launchTarget: async () => ({ code: "machine-not-found" }),
        skills: () => [],
      },
    });
    await host.call("find_threads", JSON.stringify({ description: "webhooks" }));
    const undo = host.call("cancel_last_action", "");
    await host.call("propose_action", JSON.stringify({ action: "settle", thread: "t1" }));
    release();
    expect(await undo).toEqual({ error: "read-back-open" });
    expect(undone).toBe(0);
  });

  it("refuses an undo when a read-back opened and was cancelled while it waited", async () => {
    const gate = new ReadBackGate<VoiceActRequest>({
      submitConfirmed: async (request) => ({ ok: true, kind: request.kind }),
    });
    let undone = 0;
    let release!: () => void;
    const words = new Promise<void>((resolve) => (release = resolve));
    const host = createToolHost({
      reads: fakeReads([item("a", { title: "Retry webhooks", kind: "input" })]),
      handles: new HandleTable(),
      timeZone: () => LA,
      acting: {
        gate,
        undo: async () => {
          undone += 1;
          return { undone: "settle", sent: true };
        },
        lastUserTurn: async (waitMs) => {
          if (waitMs !== 0) await words;
          return { id: "u1", text: "cancel that" };
        },
        launchTarget: async () => ({ code: "machine-not-found" }),
        skills: () => [],
      },
    });
    await host.call("find_threads", JSON.stringify({ description: "webhooks" }));
    const undo = host.call("cancel_last_action", "");
    await host.call("propose_action", JSON.stringify({ action: "settle", thread: "t1" }));
    gate.cancel();
    release();
    expect(await undo).toEqual({ error: "read-back-open" });
    expect(undone).toBe(0);
  });
});
