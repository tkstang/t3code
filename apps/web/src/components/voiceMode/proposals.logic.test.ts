import { ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { HandleTable } from "./handles.logic";
import { buildProposal, type LaunchTarget, type ProposalContext } from "./proposals.logic";
import type { VoiceReads, VoiceThreadItem, VoiceThreadState } from "./voiceReads.logic";

const ITEM: VoiceThreadItem = {
  key: "studio:retry",
  environmentId: "studio",
  threadId: "retry",
  title: "Retry webhook deliveries",
  machine: "Studio",
  kind: "input",
  createdAt: "2026-12-18T10:00:00Z",
  updatedAt: "2026-12-18T15:00:00Z",
};

const QUESTION: VoiceThreadState = {
  messages: [],
  runs: [],
  questions: [],
  items: [],
  pending: {
    kind: "question",
    requestId: "req-1",
    answerable: true,
    questions: [
      {
        id: "backoff",
        text: "Which backoff?",
        options: [
          { label: "Exponential", description: "5 tries", value: "exp" },
          { label: "Linear", description: "3 tries" },
        ],
        multiSelect: false,
        allowFreeText: true,
        required: true,
      },
    ],
  },
};

const TARGET: LaunchTarget = {
  environmentId: "dev",
  projectId: "stoa",
  machine: "Dev",
  project: "Stoa",
  modelSelection: {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus-5-5",
  },
  runtimeMode: "full-access",
};

function context(
  options: { state?: () => VoiceThreadState; thread?: string } = {},
): ProposalContext & { readonly handles: HandleTable } {
  const handles = new HandleTable();
  handles.handle(ITEM.key);
  const reads: VoiceReads = {
    items: () => [ITEM],
    machines: () => [],
    read: async () => options.state?.() ?? QUESTION,
    search: async () => [],
  };
  return {
    reads,
    handles,
    ...(options.thread === undefined ? {} : { thread: options.thread }),
    launchTarget: async (machine) => (machine === "dev" ? TARGET : { code: "machine-not-found" }),
    skills: ["debrief", "next-steps"],
  };
}

async function readBack(input: unknown, ctx = context()) {
  const result = await buildProposal(input, ctx);
  return result.ok ? result.proposal.readBack : result.code;
}

describe("propose_action", () => {
  it("writes each read-back from resolved fields, ending with the closing question", async () => {
    expect(await readBack({ action: "reply", thread: "t1", text: "Use exponential backoff" })).toBe(
      "Reply to Retry webhook deliveries, on Studio: 'Use exponential backoff'. Okay to proceed?",
    );
    expect(await readBack({ action: "snooze", thread: "t1", preset: "tomorrow-morning" })).toBe(
      "Snooze Retry webhook deliveries until tomorrow morning, on Studio. Okay to proceed?",
    );
    expect(await readBack({ action: "mark-read", thread: "t1" })).toBe(
      "Mark Retry webhook deliveries as read, on Studio. Okay to proceed?",
    );
    expect(await readBack({ action: "settle", thread: "t9" })).toBe("thread-not-found");
    expect(await readBack({ action: "reply", thread: "t1", text: "token=abc123secret" })).toBe(
      "text-looks-secret",
    );
    // Steering joins a running turn: offered only in a single-thread session.
    expect(await readBack({ action: "steer", thread: "t1", text: "stop" })).toBe(
      "action-not-offered",
    );
  });

  it("answers by option number or label, sending the option's value, and reads free text in full", async () => {
    const byNumber = await buildProposal(
      { action: "answer", thread: "t1", answers: [{ options: [1] }] },
      context(),
    );
    expect(byNumber).toMatchObject({
      ok: true,
      proposal: {
        request: { kind: "answer", requestId: "req-1", answers: { backoff: "exp" } },
        readBack: "Answer 'Exponential' on Retry webhook deliveries, on Studio. Okay to proceed?",
      },
    });
    expect(
      await buildProposal(
        { action: "answer", thread: "t1", answers: [{ options: ["linear"] }] },
        context(),
      ),
    ).toMatchObject({ ok: true, proposal: { request: { answers: { backoff: "Linear" } } } });
    const long = "x".repeat(600);
    expect(await readBack({ action: "answer", thread: "t1", answers: [{ text: long }] })).toContain(
      long,
    );
    expect(await readBack({ action: "answer", thread: "t1", answers: [{ options: [3] }] })).toBe(
      "unknown-option",
    );
    expect(await readBack({ action: "answer", thread: "t1", answers: [{ options: [1, 2] }] })).toBe(
      "one-option-only",
    );
  });

  it("refuses an answer with nothing pending, and voids one whose question changed", async () => {
    let state = QUESTION;
    const ctx = context({ state: () => state });
    const built = await buildProposal(
      { action: "answer", thread: "t1", answers: [{ options: [1] }] },
      ctx,
    );
    expect(built.ok && (await built.proposal.stillValid?.())).toBe(true);
    state = { ...QUESTION, pending: { ...QUESTION.pending!, requestId: "req-2" } as never };
    expect(built.ok && (await built.proposal.stillValid?.())).toBe(false);
    state = { ...QUESTION, pending: undefined } as never;
    expect(
      await readBack({ action: "answer", thread: "t1", answers: [{ options: [1] }] }, ctx),
    ).toBe("no-pending-request");
  });

  it("acts on a single-thread session's own thread only, its way", async () => {
    const ctx = context({ thread: ITEM.key });
    expect(await readBack({ action: "steer", text: "Skip the docs" }, ctx)).toBe(
      "Steer Retry webhook deliveries, on Studio: 'Skip the docs'. Okay to proceed?",
    );
    expect(await readBack({ action: "mark-read" }, ctx)).toBe("action-not-offered");
    expect(
      await readBack({ action: "launch", machine: "dev", project: "stoa", prompt: "x" }, ctx),
    ).toBe("action-not-offered");
  });

  it("reads a launch and a skill run back with the full prompt, model and mode", async () => {
    expect(
      await readBack({
        action: "launch",
        machine: "dev",
        project: "stoa",
        prompt: "Index backlinks",
      }),
    ).toBe(
      "Start a new thread on Dev in Stoa, with claude-opus-5-5 in full-access, prompt: 'Index backlinks'. Okay to proceed?",
    );
    const skill = await buildProposal(
      {
        action: "run-skill",
        machine: "dev",
        project: "stoa",
        skill: "/debrief",
        arguments: "the three Stoa threads active since 9 AM",
      },
      context(),
    );
    expect(skill).toMatchObject({
      ok: true,
      proposal: {
        request: { kind: "launch", prompt: "/debrief the three Stoa threads active since 9 AM" },
        readBack:
          "Start a new thread on Dev in Stoa, with claude-opus-5-5 in full-access, prompt: '/debrief the three Stoa threads active since 9 AM'. Okay to proceed?",
        launch: { provider: "claudeAgent", model: "claude-opus-5-5", runtimeMode: "full-access" },
      },
    });
    expect(
      await readBack({ action: "run-skill", machine: "dev", project: "stoa", skill: "deploy" }),
    ).toBe("skill-not-allowed");
    expect(
      await readBack({ action: "launch", machine: "laptop", project: "stoa", prompt: "x" }),
    ).toBe("machine-not-found");
  });
});
