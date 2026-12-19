import { ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { HandleTable } from "./handles.logic";
import {
  buildProposal,
  machineLeadsClash,
  type LaunchTarget,
  type ProposalContext,
} from "./proposals.logic";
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
        header: "Backoff",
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

const QUESTION_ONE = (
  QUESTION.pending as Extract<VoiceThreadState["pending"], { kind: "question" }>
).questions[0]!;

const TARGET: LaunchTarget = {
  environmentId: "dev",
  projectId: "stoa",
  machine: "Dev",
  project: "Stoa",
  modelSelection: {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus-5-5",
  },
  provider: "Claude Proxy",
  driver: "claudeAgent",
  otherDestinations: [],
  runtimeMode: "full-access",
};

function context(
  options: {
    state?: () => VoiceThreadState;
    thread?: string;
    items?: readonly VoiceThreadItem[];
  } = {},
): ProposalContext & { readonly handles: HandleTable } {
  const handles = new HandleTable();
  handles.handle(ITEM.key);
  const reads: VoiceReads = {
    items: () => options.items ?? [ITEM],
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
      "Snooze Retry webhook deliveries, on Studio, until tomorrow morning. Okay to proceed?",
    );
    expect(await readBack({ action: "mark-read", thread: "t1" })).toBe(
      "Mark as read Retry webhook deliveries, on Studio. Okay to proceed?",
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
        readBack:
          "Answer Retry webhook deliveries, on Studio, the question 'Backoff: Which backoff?': option 1, 'Exponential', described as '5 tries'. Okay to proceed?",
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
      "Start a new thread on Dev in Stoa, with claude-opus-5-5 on Claude Proxy in full-access, prompt: 'Index backlinks'. Okay to proceed?",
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
        request: {
          kind: "launch",
          prompt: "/debrief the three Stoa threads active since 9 AM",
          skill: "debrief",
        },
        readBack:
          "Start a new thread on Dev in Stoa, with claude-opus-5-5 on Claude Proxy in full-access, running the skill debrief, with: 'the three Stoa threads active since 9 AM'. Okay to proceed?",
        launch: { provider: "Claude Proxy", model: "claude-opus-5-5", runtimeMode: "full-access" },
      },
    });
    expect(
      await readBack({ action: "run-skill", machine: "dev", project: "stoa", skill: "deploy" }),
    ).toBe("skill-not-allowed");
    // A name a provider would cut short ("review." runs "review") is never a skill run.
    expect(
      await readBack(
        { action: "run-skill", machine: "dev", project: "stoa", skill: "review." },
        { ...context(), skills: ["review."] },
      ),
    ).toBe("skill-name-invalid");
    expect(
      await readBack({ action: "launch", machine: "laptop", project: "stoa", prompt: "x" }),
    ).toBe("machine-not-found");
  });

  it("leaves a request with several questions to T3", async () => {
    const two: VoiceThreadState = {
      ...QUESTION,
      pending: {
        kind: "question",
        requestId: "req-2",
        answerable: true,
        questions: [
          { ...QUESTION_ONE, id: "q1", header: "Deploy now" },
          { ...QUESTION_ONE, id: "q2", header: "Notify team" },
        ],
      },
    };
    expect(
      await readBack(
        {
          action: "answer",
          thread: "t1",
          answers: [
            { question: 1, options: ["Linear"] },
            { question: 2, options: ["Exponential"] },
          ],
        },
        context({ state: () => two }),
      ),
    ).toBe("several-questions-answer-in-t3");
  });

  it("voids an answer when a choice's value changed under the same question ids", async () => {
    let state = QUESTION;
    const ctx = context({ state: () => state });
    const built = await buildProposal(
      { action: "answer", thread: "t1", answers: [{ options: [1] }] },
      ctx,
    );
    state = {
      ...QUESTION,
      pending: {
        ...(QUESTION.pending as Extract<VoiceThreadState["pending"], { kind: "question" }>),
        questions: [
          {
            ...QUESTION_ONE,
            options: [{ label: "Exponential", description: "5 tries", value: "exp-fast" }],
          },
        ],
      },
    };
    expect(built.ok && (await built.proposal.stillValid?.())).toBe(false);
  });

  it("refuses a prompt that would run a skill outside the allowlist", async () => {
    for (const prompt of [
      "Please run $deploy now",
      "/deploy the service",
      "/2review this",
      "Use $foo.bar here",
      "Use $2foo.bar here",
      "Check $2kn",
      "Costs $20k",
      "About €1.5",
      "Check this，/review",
      "Read docs/setup.md",
    ]) {
      expect(await readBack({ action: "launch", machine: "dev", project: "stoa", prompt })).toBe(
        "prompt-names-a-skill",
      );
    }
    expect(
      await readBack({
        action: "run-skill",
        machine: "dev",
        project: "stoa",
        skill: "debrief",
        arguments: "then /deploy",
      }),
    ).toBe("prompt-names-a-skill");
    expect(
      await readBack({
        action: "launch",
        machine: "dev",
        project: "stoa",
        prompt: "Index backlinks",
      }),
    ).toContain("Start a new thread");
  });

  it("names the project when another thread on the machine has the same title, else refuses", async () => {
    const twin = { ...ITEM, key: "studio:other", threadId: "other" };
    expect(
      await readBack(
        { action: "settle", thread: "t1" },
        context({
          items: [
            { ...ITEM, project: "api" },
            { ...twin, project: "web" },
          ],
        }),
      ),
    ).toBe("Settle Retry webhook deliveries in api, on Studio. Okay to proceed?");
    expect(
      await readBack(
        { action: "settle", thread: "t1" },
        context({
          items: [
            { ...ITEM, project: "api" },
            { ...twin, project: "api" },
          ],
        }),
      ),
    ).toBe("target-ambiguous");
    expect(
      await readBack(
        { action: "settle", thread: "t1" },
        context({
          items: [
            { ...ITEM, project: "Ops-West" },
            { ...twin, project: "Ops West" },
          ],
        }),
      ),
    ).toBe("target-ambiguous");
    // A qualified label must not sound like another thread's own title.
    const third = {
      ...ITEM,
      key: "studio:third",
      threadId: "third",
      title: "Retry webhook deliveries in api",
    };
    expect(
      await readBack(
        { action: "settle", thread: "t1" },
        context({ items: [{ ...ITEM, project: "api" }, { ...twin, project: "web" }, third] }),
      ),
    ).toBe("target-ambiguous");
  });

  it("qualifies a title that sounds like another thread's qualified label, before refusing", async () => {
    const literal = {
      ...ITEM,
      title: "Retry webhook deliveries in API",
      project: "Operations",
    };
    const other = { ...ITEM, key: "studio:other", threadId: "other", project: "API" };
    expect(
      await readBack({ action: "settle", thread: "t1" }, context({ items: [literal, other] })),
    ).toBe("Settle Retry webhook deliveries in API in Operations, on Studio. Okay to proceed?");
  });

  it("runs skills only on providers that run /name, and never one that could be heard as another", async () => {
    const pi = { ...context(), launchTarget: async () => ({ ...TARGET, driver: "pi" }) };
    expect(
      await readBack(
        { action: "run-skill", machine: "dev", project: "stoa", skill: "debrief" },
        pi,
      ),
    ).toBe("skill-runs-unsupported-provider");
    const both = { ...context(), skills: ["review", "review-with-fix"] };
    expect(
      await readBack(
        { action: "run-skill", machine: "dev", project: "stoa", skill: "review-with-fix" },
        both,
      ),
    ).toBe("skill-ambiguous");
    expect(
      await readBack(
        { action: "run-skill", machine: "dev", project: "stoa", skill: "review", arguments: "fix" },
        both,
      ),
    ).toBe("skill-ambiguous");
    expect(
      await readBack(
        {
          action: "run-skill",
          machine: "dev",
          project: "stoa",
          skill: "review",
          arguments: "the API",
        },
        both,
      ),
    ).toContain("running the skill review, with: 'the API'");
  });

  it("refuses a skill whose words end where another's arguments would start, and silent arguments", async () => {
    const pair = { ...context(), skills: ["review", "review-with"] };
    expect(
      await readBack(
        { action: "run-skill", machine: "dev", project: "stoa", skill: "review-with" },
        pair,
      ),
    ).toBe("skill-ambiguous");
    expect(
      await readBack(
        { action: "run-skill", machine: "dev", project: "stoa", skill: "debrief", arguments: "!" },
        context(),
      ),
    ).toBe("input-invalid");
  });

  it("numbers each chosen option, so a set can't sound like one option, and refuses labels that fake numbers", async () => {
    const colours = (labels: readonly string[]): VoiceThreadState => ({
      ...QUESTION,
      pending: {
        kind: "question",
        requestId: "req-3",
        answerable: true,
        questions: [
          {
            ...QUESTION_ONE,
            multiSelect: true,
            options: labels.map((label) => ({ label, description: label })),
          },
        ],
      },
    });
    const pick = (options: number[], labels = ["Red", "Blue", "Red, Blue"]) =>
      readBack(
        { action: "answer", thread: "t1", answers: [{ options }] },
        context({ state: () => colours(labels) }),
      );
    expect(await pick([1, 2])).toBe(
      "Answer Retry webhook deliveries, on Studio, the question 'Backoff: Which backoff?': option 1, 'Red', and option 2, 'Blue'. Okay to proceed?",
    );
    expect(await pick([3])).toBe(
      "Answer Retry webhook deliveries, on Studio, the question 'Backoff: Which backoff?': option 3, 'Red, Blue'. Okay to proceed?",
    );
    expect(await pick([1], ["Red and option 2 Blue", "Blue"])).toBe("options-ambiguous");
    // "twenty" then "One Red" would sound like option twenty-one.
    const many = Array.from({ length: 21 }, (_, at) => `Colour ${String.fromCharCode(97 + at)}`);
    many[19] = "One Red";
    many[20] = "Red";
    expect(await pick([21], many)).toBe("options-ambiguous");
    expect(await pick([1], ["Red", "red"])).toBe("options-ambiguous");
    expect(
      await readBack(
        { action: "answer", thread: "t1", answers: [{ text: "option 1 Exponential" }] },
        context(),
      ),
    ).toBe("text-sounds-like-an-option");
  });

  it("refuses a read-back whose words could start with another thread's lead", async () => {
    const blue = { ...ITEM, title: "Blue" };
    const blueOnDeploy = {
      ...ITEM,
      key: "studio:other",
      threadId: "other",
      title: "Blue on Deploy",
    };
    // "Reply to Blue, on Studio: 'x'" can't start like "Reply to Blue on Deploy, on Studio".
    expect(
      await readBack(
        { action: "reply", thread: "t1", text: "Ship it" },
        context({ items: [blue, blueOnDeploy] }),
      ),
    ).toContain("Reply to Blue, on Studio");
    const deploy = { ...ITEM, title: "Deploy" };
    const deployOnStudioNow = {
      ...ITEM,
      key: "studio:other",
      threadId: "other",
      title: "Deploy, on Studio: now",
    };
    expect(
      await readBack(
        // Heard as "Reply to <Deploy, on Studio: now>, on Studio: 'ship it'" for the other thread.
        { action: "reply", thread: "t1", text: "now, on Studio, ship it" },
        context({ items: [deploy, deployOnStudioNow] }),
      ),
    ).toBe("target-ambiguous");
  });

  it("refuses a launch whose machine and project could be heard as another destination", async () => {
    const ctx = {
      ...context(),
      launchTarget: async () => ({
        ...TARGET,
        machine: "Studio",
        project: "QA in Web",
        otherDestinations: [{ machine: "Studio in QA", project: "Web" }],
      }),
    };
    expect(
      await readBack(
        { action: "launch", machine: "studio", project: "qa in web", prompt: "x" },
        ctx,
      ),
    ).toBe("destination-ambiguous");
  });

  it("treats machine names as clashing when one could run into the other's lead", () => {
    expect(machineLeadsClash("Studio", "Studio in QA")).toBe(true);
    expect(machineLeadsClash("Studio in QA", "studio")).toBe(true);
    expect(machineLeadsClash("Studio", "studio")).toBe(true);
    expect(machineLeadsClash("Studio", "Studio In")).toBe(true);
    expect(machineLeadsClash("Studio", "Studio Mini")).toBe(false);
  });

  it("reads the question too, so a replaced question with the same choices can't take the yes", async () => {
    const swapped = (text: string): VoiceThreadState => ({
      ...QUESTION,
      pending: {
        ...(QUESTION.pending as Extract<VoiceThreadState["pending"], { kind: "question" }>),
        questions: [{ ...QUESTION_ONE, text }],
      },
    });
    const run = await readBack(
      { action: "answer", thread: "t1", answers: [{ options: [1] }] },
      context({ state: () => swapped("Run the tests?") }),
    );
    const discard = await readBack(
      { action: "answer", thread: "t1", answers: [{ options: [1] }] },
      context({ state: () => swapped("Discard the local changes?") }),
    );
    expect(run).toContain("the question 'Backoff: Run the tests?'");
    expect(run).not.toBe(discard);
    // The header and the chosen option's description tell apart questions alike otherwise.
    const variant = (change: Partial<typeof QUESTION_ONE>): VoiceThreadState => ({
      ...QUESTION,
      pending: {
        ...(QUESTION.pending as Extract<VoiceThreadState["pending"], { kind: "question" }>),
        questions: [{ ...QUESTION_ONE, ...change }],
      },
    });
    const pickFirst = (state: VoiceThreadState) =>
      readBack(
        { action: "answer", thread: "t1", answers: [{ options: [1] }] },
        context({ state: () => state }),
      );
    const base = await pickFirst(variant({}));
    expect(await pickFirst(variant({ header: "Production deploy" }))).not.toBe(base);
    expect(
      await pickFirst(
        variant({ options: [{ label: "Exponential", description: "Deletes the queue" }] }),
      ),
    ).not.toBe(base);
    expect(
      await pickFirst(variant({ options: [{ label: "Exponential", description: "Option B" }] })),
    ).toBe("options-ambiguous");
    expect(
      await pickFirst(
        variant({ options: [{ label: "Exponential", description: "x".repeat(201) }] }),
      ),
    ).toBe("options-ambiguous");
    expect(await pickFirst(variant({ header: "Pick the option" }))).toBe("question-not-voice-safe");
    expect(
      await readBack(
        { action: "answer", thread: "t1", answers: [{ text: "now" }] },
        context({ state: () => swapped("Pick the text to use") }),
      ),
    ).toBe("question-not-voice-safe");
    expect(
      await readBack(
        { action: "answer", thread: "t1", answers: [{ text: "Exponential with jitter" }] },
        context(),
      ),
    ).toContain("the text 'Exponential with jitter'");
  });

  it("refuses a question or label that masking would change, since replacements could sound alike", async () => {
    const withText = (text: string, label = "Yes"): VoiceThreadState => ({
      ...QUESTION,
      pending: {
        ...(QUESTION.pending as Extract<VoiceThreadState["pending"], { kind: "question" }>),
        questions: [{ ...QUESTION_ONE, text, options: [{ label, description: label }] }],
      },
    });
    expect(
      await readBack(
        { action: "answer", thread: "t1", answers: [{ options: [1] }] },
        context({ state: () => withText("Send it to the webhook with token=staging?") }),
      ),
    ).toBe("question-not-voice-safe");
    expect(
      await readBack(
        { action: "answer", thread: "t1", answers: [{ options: [1] }] },
        context({ state: () => withText("Which key?", "api_key=abc123") }),
      ),
    ).toBe("options-ambiguous");
    expect(
      await readBack(
        { action: "answer", thread: "t1", answers: [{ options: [1] }] },
        context({ state: () => withText("Which target?", `${"long ".repeat(45)}staging`) }),
      ),
    ).toBe("options-ambiguous");
  });
});
