import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { VoiceActs, type SendResult } from "./acts.logic";
import type { VoiceActRequest } from "./intents.logic";

const TARGET = { environmentId: "studio", threadId: "retry" };
const REPLY: VoiceActRequest = { kind: "reply", target: TARGET, text: "Use exponential backoff." };
const SETTLE: VoiceActRequest = { kind: "settle", target: TARGET };

function setup(results: SendResult[] = [], refusal?: string) {
  const sent: VoiceActRequest[] = [];
  const notes: string[] = [];
  const launched: { threadId: string; skill: string; owner: object | undefined }[] = [];
  const acts = new VoiceActs(
    {
      refusal: () => refusal,
      send: async (request) => {
        sent.push(request);
        return results.shift() ?? { outcome: "sent" };
      },
    },
    (request) => `${request.kind} on Retry`,
    {
      note: (text) => notes.push(text),
      changed: () => {},
      skillLaunched: (launch, owner) =>
        launched.push({ threadId: launch.threadId, skill: launch.skill, owner }),
    },
  );
  return { acts, sent, notes, launched };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("voice acts (decision V3)", () => {
  it("holds a reply for the undo delay, then sends it once", async () => {
    const { acts, sent } = setup();
    expect(await acts.submitConfirmed(REPLY)).toMatchObject({ ok: true });
    expect(acts.views()).toMatchObject([{ state: "waiting", undoable: true }]);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([REPLY]);
    expect(acts.views()).toMatchObject([{ state: "sent", undoable: false }]);
    expect(await acts.undo()).toEqual({ error: "already-sent" });
  });

  it("cancels a held act on undo inside the window, so nothing is sent", async () => {
    const { acts, sent } = setup();
    await acts.submitConfirmed(REPLY);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await acts.undo()).toEqual({ undone: "reply", sent: false });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toEqual([]);
    expect(acts.views()).toMatchObject([{ state: "cancelled" }]);
  });

  it("sends a state act at once and undoes it with the opposite command", async () => {
    const { acts, sent } = setup();
    expect(await acts.submitConfirmed(SETTLE)).toEqual({ ok: true, kind: "settle, done" });
    expect(await acts.undo()).toEqual({ undone: "settle", sent: true });
    expect(sent).toEqual([SETTLE, { kind: "unsettle", target: TARGET }]);
    expect(await acts.undo()).toEqual({ error: "nothing-to-undo" });
  });

  it("hands on a skill run that left the page, sent or maybe, but not one refused or undone", async () => {
    const run = (skill?: string): VoiceActRequest => ({
      kind: "launch",
      environmentId: "studio",
      projectId: "stoa",
      title: "Debrief",
      prompt: "/debrief",
      modelSelection: { instanceId: "claude", model: "claude-opus-5-5" } as never,
      runtimeMode: "full-access",
      ...(skill === undefined ? {} : { skill }),
    });
    const { acts, launched } = setup([
      { outcome: "sent", threadId: "a" },
      { outcome: "unknown", threadId: "b" },
      { outcome: "refused", code: "nope" },
      { outcome: "sent", threadId: "d" },
    ]);
    const owner = {};
    for (const request of [run("debrief"), run("debrief"), run("debrief"), run()]) {
      await acts.submitConfirmed(request, owner);
      await vi.advanceTimersByTimeAsync(2_000);
    }
    await acts.submitConfirmed(run("debrief"), owner);
    await acts.undo();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(launched).toEqual([
      { threadId: "a", skill: "debrief", owner },
      { threadId: "b", skill: "debrief", owner },
    ]);
  });

  it("reports an unknown outcome and never resends it", async () => {
    const { acts, sent, notes } = setup([{ outcome: "unknown" }, { outcome: "unknown" }]);
    expect(await acts.submitConfirmed(SETTLE)).toEqual({ ok: "unknown", kind: "settle" });
    await acts.submitConfirmed(REPLY);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sent).toEqual([SETTLE, REPLY]);
    expect(notes.at(-1)).toContain("unknown whether T3 received the reply");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(2);
  });

  it("treats a throw while sending as unknown, and a refusal as nothing sent", async () => {
    const throwing = new VoiceActs(
      {
        refusal: () => undefined,
        send: async () => {
          throw new Error("socket closed");
        },
      },
      () => "act",
      { note: () => {}, changed: () => {} },
    );
    expect(await throwing.submitConfirmed(SETTLE)).toEqual({ ok: "unknown", kind: "settle" });
    const { acts, sent } = setup([], "not-permitted");
    expect(await acts.submitConfirmed(REPLY)).toEqual({ ok: false, code: "not-permitted" });
    expect(sent).toEqual([]);
  });

  it("lets a session's voice undo reach only its own act, and never offers an uncertain reversal again", async () => {
    const { acts, sent } = setup([{ outcome: "sent" }, { outcome: "unknown" }]);
    const earlier = {};
    const later = {};
    await acts.forSession(earlier).submitConfirmed(SETTLE);
    expect(await acts.undo(later)).toEqual({ error: "nothing-to-undo" });
    expect(await acts.undo(earlier)).toEqual({ error: "undo-unknown" });
    expect(acts.views()).toMatchObject([{ state: "undo-unknown", undoable: false }]);
    expect(await acts.undo()).toEqual({ error: "nothing-to-undo" });
    expect(sent).toEqual([SETTLE, { kind: "unsettle", target: TARGET }]);
  });
});
