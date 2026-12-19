// Custom (tkstang/voice): `propose_action`, ported from Switchboard src/core/voice/proposals.ts at
// 782442c. The page builds the exact request and writes the read-back from resolved fields;
// nothing here sends anything. See fork/features/voice.md.
import type { ModelSelection, RuntimeMode } from "@t3tools/contracts";

import { field, FIELDS } from "./fields.logic";
import { maskSecrets } from "./redact.logic";
import type { GateProposal } from "./gate.logic";
import type { HandleTable } from "./handles.logic";
import {
  answerValues,
  launchTitle,
  textRefusal,
  VOICE_TEXT_MAX,
  type VoiceActRequest,
  type VoiceAnswer,
} from "./intents.logic";
import { normalizeSpoken, READ_BACK_CLOSING } from "./readback.logic";
import { isToolError, itemOfHandle, objectArgs } from "./readTools.logic";
import { questionSignature, type VoiceReads, type VoiceThreadItem } from "./voiceReads.logic";
import { SNOOZE_PRESETS, type SnoozePreset } from "./window.logic";

export const PROPOSE_ACTIONS = [
  "answer",
  "reply",
  "steer",
  "snooze",
  "unsnooze",
  "settle",
  "unsettle",
  "mark-read",
  "mark-unread",
  "launch",
  "run-skill",
] as const;
export type ProposeAction = (typeof PROPOSE_ACTIONS)[number];

/** A single-thread session acts only on its thread, and only these ways (decision V7). */
export const THREAD_MODE_ACTIONS: readonly ProposeAction[] = [
  "answer",
  "reply",
  "steer",
  "snooze",
  "settle",
];
/** A full session doesn't steer; a single-thread session does. */
export const EVERYTHING_ACTIONS: readonly ProposeAction[] = PROPOSE_ACTIONS.filter(
  (action) => action !== "steer",
);

const NAME_MAX = 200;
const ANSWERS_MAX = 10;
const ARGUMENT_MAX = 2000;

/** Where a launch goes and what it runs with, resolved by the page. */
export interface LaunchTarget {
  readonly environmentId: string;
  readonly projectId: string;
  readonly machine: string;
  readonly project: string;
  readonly modelSelection: ModelSelection;
  /** The provider instance's name, spoken so two instances of one model can't be confused. */
  readonly provider: string;
  /** The provider's driver kind: only some run `/name` as a skill. */
  readonly driver: string;
  /** Every other place a launch could go: their spoken leads must not begin this read-back. */
  readonly otherDestinations: readonly { readonly machine: string; readonly project: string }[];
  readonly runtimeMode: RuntimeMode;
}

export interface ProposalContext {
  readonly reads: VoiceReads;
  readonly handles: HandleTable;
  /** A single-thread session's thread (`environmentId:threadId`). */
  readonly thread?: string;
  readonly launchTarget: (
    machine: string,
    project: string,
  ) => Promise<LaunchTarget | { readonly code: string }>;
  /** Skills voice may launch by name. */
  readonly skills: readonly string[];
}

export type VoiceProposal = GateProposal<VoiceActRequest>;

export type ProposalResult =
  | { readonly ok: true; readonly proposal: VoiceProposal }
  | { readonly ok: false; readonly code: string };

/** Builds a proposal from the model's arguments, or refuses with a closed code. */
export async function buildProposal(
  input: unknown,
  context: ProposalContext,
): Promise<ProposalResult> {
  const args = objectArgs(input, [
    "action",
    "thread",
    "answers",
    "text",
    "preset",
    "machine",
    "project",
    "prompt",
    "skill",
    "arguments",
  ]);
  const action = args?.action;
  if (
    args === undefined ||
    typeof action !== "string" ||
    !(PROPOSE_ACTIONS as readonly string[]).includes(action)
  ) {
    return { ok: false, code: "input-invalid" };
  }
  const allowed = context.thread === undefined ? EVERYTHING_ACTIONS : THREAD_MODE_ACTIONS;
  if (!allowed.includes(action as ProposeAction)) return { ok: false, code: "action-not-offered" };
  if (action === "launch" || action === "run-skill") return launchProposal(action, args, context);
  return threadProposal(action as ProposeAction, args, context);
}

async function threadProposal(
  action: ProposeAction,
  args: Record<string, unknown>,
  context: ProposalContext,
): Promise<ProposalResult> {
  const handle =
    args.thread ??
    (context.thread === undefined ? undefined : context.handles.handle(context.thread));
  const item = itemOfHandle(handle, context.reads.items(), context.handles);
  if (isToolError(item)) return { ok: false, code: item.error };
  if (context.thread !== undefined && item.key !== context.thread) {
    return { ok: false, code: "other-thread" };
  }
  const target = { environmentId: item.environmentId, threadId: item.threadId };
  // The read-back must name one thread, compared as it would be heard (redacted, bounded,
  // normalized): the plain title if no other thread on the machine could sound like it, else the
  // title with its project, else refused.
  const label = (thread: VoiceThreadItem) => field("title", thread.title);
  const qualified = (thread: VoiceThreadItem) =>
    thread.project === undefined
      ? undefined
      : `${field("title", thread.title)} in ${field("project", thread.project)}`;
  const onMachine = normalizeSpoken(field("machine", item.machine));
  const taken = new Set(
    context.reads
      .items()
      .flatMap((other) =>
        other.key !== item.key && normalizeSpoken(field("machine", other.machine)) === onMachine
          ? [label(other), qualified(other)]
          : [],
      )
      .flatMap((text) => (text === undefined ? [] : [normalizeSpoken(text)])),
  );
  const title = [label(item), qualified(item)].find(
    (text) => text !== undefined && !taken.has(normalizeSpoken(text)),
  );
  if (title === undefined) return { ok: false, code: "target-ambiguous" };
  const machine = field("machine", item.machine);
  const selectedKey = item.key;
  // Every thread read-back leads with its target, "<verb> <title>, on <machine>", then what it
  // does. If its words could also start with another thread's lead, the content and the title
  // could trade words ("'Red' on Blue on Deploy"), so it is refused.
  const others = context.reads.items().filter((other) => other.key !== item.key);
  const head = (verb: string) => `${verb} ${title}, on ${machine}`;
  const heardAsAnother = (verb: string, readBack: string) => {
    const said = normalizeSpoken(readBack);
    return others.some((other) =>
      [label(other), qualified(other)].some((name) => {
        if (name === undefined) return false;
        const lead = normalizeSpoken(`${verb} ${name}, on ${field("machine", other.machine)}`);
        return said === lead || said.startsWith(`${lead} `);
      }),
    );
  };
  const proposal = (verb: string, request: VoiceActRequest, readBack: string): ProposalResult =>
    heardAsAnother(verb, closed(readBack))
      ? { ok: false, code: "target-ambiguous" }
      : { ok: true, proposal: { action, request, readBack: closed(readBack), selectedKey } };
  switch (action) {
    case "answer":
      return answerProposal(
        args.answers,
        {
          target,
          head: head("Answer"),
          selectedKey,
          heardAsAnother: (r) => heardAsAnother("Answer", r),
        },
        context,
      );
    case "reply":
    case "steer": {
      if (typeof args.text !== "string") return { ok: false, code: "input-invalid" };
      const refused = textRefusal(args.text, VOICE_TEXT_MAX);
      if (refused !== undefined) return refused;
      const verb = action === "reply" ? "Reply to" : "Steer";
      return proposal(
        verb,
        { kind: action, target, text: args.text },
        `${head(verb)}: ${quoted(args.text)}`,
      );
    }
    case "snooze": {
      const preset = args.preset;
      if (typeof preset !== "string" || !(SNOOZE_PRESETS as readonly string[]).includes(preset)) {
        return { ok: false, code: "input-invalid" };
      }
      return proposal(
        "Snooze",
        { kind: "snooze", target, preset: preset as SnoozePreset },
        `${head("Snooze")}, ${SNOOZE_WORDS[preset as SnoozePreset]}.`,
      );
    }
    case "unsnooze":
    case "settle":
    case "unsettle":
    case "mark-read":
    case "mark-unread":
      return proposal(
        STATE_VERBS[action],
        { kind: action, target },
        `${head(STATE_VERBS[action])}.`,
      );
    default:
      return { ok: false, code: "input-invalid" };
  }
}

/** How each preset is read; no clock time, so the words can't drift. */
const SNOOZE_WORDS: Readonly<Record<SnoozePreset, string>> = {
  "an-hour": "for an hour",
  "tomorrow-morning": "until tomorrow morning",
  "day-after-tomorrow-morning": "until the morning after tomorrow",
  "next-week": "until next week",
};

const STATE_VERBS: Readonly<
  Record<"unsnooze" | "settle" | "unsettle" | "mark-read" | "mark-unread", string>
> = {
  unsnooze: "Unsnooze",
  settle: "Settle",
  unsettle: "Unsettle",
  "mark-read": "Mark as read",
  "mark-unread": "Mark as unread",
};

async function answerProposal(
  input: unknown,
  thread: {
    readonly target: { readonly environmentId: string; readonly threadId: string };
    /** "Answer <title>, on <machine>". */
    readonly head: string;
    readonly selectedKey: string;
    readonly heardAsAnother: (readBack: string) => boolean;
  },
  context: ProposalContext,
): Promise<ProposalResult> {
  const answers = voiceAnswers(input);
  if (answers === undefined) return { ok: false, code: "input-invalid" };
  const { environmentId, threadId } = thread.target;
  const state = await context.reads.read(environmentId, threadId).catch(() => "thread-unavailable");
  if (typeof state === "string") return { ok: false, code: state };
  const pending = state.pending;
  if (pending === undefined) return { ok: false, code: "no-pending-request" };
  if (pending.kind !== "question") return { ok: false, code: "not-answerable-by-voice" };
  if (!pending.answerable) return { ok: false, code: "question-not-resumable" };
  // A read-back must decode to one answer. Voice answers one question at a time, and only when
  // "option N, 'label'" can't be heard another way: labels that sound alike, contain "option" or
  // start with a number word could shift a boundary ("twenty" + "one red"), so those are refused,
  // as is free text containing "option", which could pass for a choice.
  const question = pending.questions[0];
  if (question === undefined || pending.questions.length > 1) {
    return { ok: false, code: "several-questions-answer-in-t3" };
  }
  const spoken = question.options.map((option) =>
    normalizeSpoken(field("optionLabel", option.label)),
  );
  // Masking would read different labels or questions alike ("token=a", "token=b").
  const masked = (text: string) => maskSecrets(text) !== text;
  if (
    new Set(spoken).size !== spoken.length ||
    question.options.some((option) => masked(option.label)) ||
    // A label longer than its read-back bound would be clipped, hiding how it differs.
    question.options.some((option) => option.label.length > FIELDS.optionLabel.limit) ||
    spoken.some(
      (label) =>
        label === "" || /\b(?:option|described as)\b/u.test(label) || NUMBER_START.test(label),
    )
  ) {
    return { ok: false, code: "options-ambiguous" };
  }
  // The question runs until "option" (a choice) or "the text" (free text), so it may contain
  // neither, and must be read whole.
  // The header is read too, so a question differing only in it is told apart.
  const header = question.header.trim();
  const spokenQuestion = normalizeSpoken(field("question", question.text));
  const spokenHeader = normalizeSpoken(header);
  if (
    question.text.length > QUESTION_READ_MAX ||
    header.length > HEADER_READ_MAX ||
    masked(question.text) ||
    masked(header) ||
    spokenQuestion === "" ||
    /\b(?:option|the text)\b/u.test(`${spokenHeader} ${spokenQuestion}`)
  ) {
    return { ok: false, code: "question-not-voice-safe" };
  }
  if (answers.some((answer) => /\boption\b/u.test(normalizeSpoken(answer.text ?? "")))) {
    return { ok: false, code: "text-sounds-like-an-option" };
  }
  const built = answerValues(pending.questions, answers);
  if (!built.ok) return built;
  // A chosen option's description is read whole after its label, up to the next "option".
  const described = built.value.words.flatMap((words) =>
    "options" in words ? words.options.map((option) => option.description.trim()) : [],
  );
  if (
    described.some(
      (description) =>
        description.length > DESCRIPTION_READ_MAX ||
        masked(description) ||
        (description !== "" && normalizeSpoken(description) === "") ||
        /\boption\b/u.test(normalizeSpoken(description)),
    )
  ) {
    return { ok: false, code: "options-ambiguous" };
  }
  // Free text was checked unchanged by masking (`textRefusal`), so it is read as it is sent.
  const chosen = built.value.words
    .map((words) =>
      "text" in words
        ? `the text ${quoted(words.text, false)}`
        : words.options
            .map(
              (option) =>
                `option ${option.number}, ${quoted(field("optionLabel", option.label), false)}${
                  saysMore(option)
                    ? `, described as ${quoted(option.description.trim(), false)}`
                    : ""
                }`,
            )
            .join(", and "),
    )
    .join(", then ");
  // The question is read too: a replacement with the same choices must not take this yes.
  const readBack = closed(
    `${thread.head}, the question ${quoted(
      header === ""
        ? field("question", question.text)
        : `${header}: ${field("question", question.text)}`,
      false,
    )}: ${chosen}.`,
  );
  if (thread.heardAsAnother(readBack)) return { ok: false, code: "target-ambiguous" };
  const { requestId } = pending;
  const signature = questionSignature(state);
  if (signature === undefined) return { ok: false, code: "question-not-resumable" };
  return {
    ok: true,
    proposal: {
      action: "answer",
      request: {
        kind: "answer",
        target: thread.target,
        requestId,
        signature,
        answers: built.value.values,
      },
      readBack,
      selectedKey: thread.selectedKey,
      // The same request, with the same questions and choices, must still be pending.
      stillValid: async () => {
        const now = await context.reads.read(environmentId, threadId).catch(() => undefined);
        return typeof now === "object" && questionSignature(now) === signature;
      },
    },
  };
}

function voiceAnswers(input: unknown): VoiceAnswer[] | undefined {
  if (!Array.isArray(input) || input.length === 0 || input.length > ANSWERS_MAX) return undefined;
  const answers: VoiceAnswer[] = [];
  for (const value of input) {
    const answer = objectArgs(value, ["question", "options", "text"]);
    const options = answer?.options;
    if (
      answer === undefined ||
      (answer.question !== undefined &&
        (typeof answer.question !== "number" || !Number.isInteger(answer.question))) ||
      (options !== undefined &&
        (!Array.isArray(options) ||
          !options.every(
            (option) =>
              typeof option === "number" ||
              (typeof option === "string" && option.length <= NAME_MAX),
          ))) ||
      (answer.text !== undefined && typeof answer.text !== "string")
    ) {
      return undefined;
    }
    answers.push({
      ...(answer.question === undefined ? {} : { question: answer.question as number }),
      ...(options === undefined ? {} : { options: options as (number | string)[] }),
      ...(answer.text === undefined ? {} : { text: answer.text as string }),
    });
  }
  return answers;
}

async function launchProposal(
  action: "launch" | "run-skill",
  args: Record<string, unknown>,
  context: ProposalContext,
): Promise<ProposalResult> {
  if (
    typeof args.machine !== "string" ||
    typeof args.project !== "string" ||
    args.machine.length > NAME_MAX ||
    args.project.length > NAME_MAX
  ) {
    return { ok: false, code: "input-invalid" };
  }
  let prompt: string;
  // What the read-back says the thread is told: the prompt, or the skill and its arguments in
  // words, since normalization drops the slash that makes a prompt a skill run.
  let told: string;
  let skillName: string | undefined;
  if (action === "launch") {
    if (typeof args.prompt !== "string") return { ok: false, code: "input-invalid" };
    // A prompt that names a skill would run it outside the allowlist.
    if (namesASkill(args.prompt)) return { ok: false, code: "prompt-names-a-skill" };
    prompt = args.prompt;
    told = `prompt: ${quoted(prompt)}`;
  } else {
    const skill = skillPrompt(args, context.skills);
    if ("code" in skill) return { ok: false, code: skill.code };
    prompt = skill.prompt;
    skillName = skill.name;
    told = skillWords(skill.name, skill.arguments);
    // Spoken, a hyphenated name and a name with arguments can sound the same ("review-with-fix",
    // "review, with: 'fix'"): refuse when another allowed skill could be heard in these words.
    const said = normalizeSpoken(told);
    const heardAs = context.skills.some((other) => {
      if (other === skill.name) return false;
      const plain = normalizeSpoken(skillWords(other, ""));
      const withArgs = `${normalizeSpoken(`running the skill ${other}`)} with`;
      return said === plain || said === withArgs || said.startsWith(`${withArgs} `);
    });
    if (heardAs) return { ok: false, code: "skill-ambiguous" };
  }
  const refused = textRefusal(prompt, VOICE_TEXT_MAX);
  if (refused !== undefined) return refused;
  const target = await context.launchTarget(args.machine, args.project);
  if ("code" in target) return { ok: false, code: target.code };
  const lead = (machine: string, project: string) =>
    `Start a new thread on ${field("machine", machine)} in ${field("project", project)},`;
  const readBack = closed(
    `${lead(target.machine, target.project)} with ${field("title", target.modelSelection.model)} on ${field("title", target.provider)} in ${field("title", target.runtimeMode)}, ${told}`,
  );
  // As with threads: another destination whose lead could begin these words could trade words
  // with the machine and project ("Studio" + "QA in Web", "Studio in QA" + "Web").
  const said = normalizeSpoken(readBack);
  const elsewhere = target.otherDestinations.some((other) => {
    const words = normalizeSpoken(lead(other.machine, other.project));
    return said === words || said.startsWith(`${words} `);
  });
  if (elsewhere) return { ok: false, code: "destination-ambiguous" };
  // A skill run's read-back says the skill runs, so only providers that run `/name` natively
  // take one (Pi wants `/skill:name`; Codex passes `/name` through as text).
  if (action === "run-skill" && !SLASH_SKILL_DRIVERS.has(target.driver)) {
    return { ok: false, code: "skill-runs-unsupported-provider" };
  }
  const model = field("title", target.modelSelection.model);
  const runtimeMode = field("title", target.runtimeMode);
  return {
    ok: true,
    proposal: {
      action,
      request: {
        kind: "launch",
        environmentId: target.environmentId,
        projectId: target.projectId,
        title: launchTitle(prompt),
        prompt,
        modelSelection: target.modelSelection,
        runtimeMode: target.runtimeMode,
        ...(skillName === undefined ? {} : { skill: skillName }),
      },
      readBack,
      launch: {
        provider: field("title", target.provider),
        model,
        runtimeMode,
      },
    },
  };
}

/** A question read back whole, at most this long; a longer one is answered in T3. */
const QUESTION_READ_MAX = 300;
/** A question's header and a chosen option's description, read back whole; longer is answered in T3. */
const HEADER_READ_MAX = 100;
const DESCRIPTION_READ_MAX = 200;

/** A spoken label starting like a number could run on from the option number before it. */
const NUMBER_START =
  /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|point)\b/u;

/** Drivers whose agents run a leading `/name` as that skill. */
const SLASH_SKILL_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "cursor"]);

function skillWords(name: string, args: string): string {
  return args === ""
    ? `running the skill ${name}.`
    : `running the skill ${name}, with: ${quoted(args)}`;
}

/** A skill run: an allowlisted skill, launched as a thread whose prompt starts `/<skill>`. */
function skillPrompt(
  args: Record<string, unknown>,
  skills: readonly string[],
):
  | { readonly prompt: string; readonly name: string; readonly arguments: string }
  | { readonly code: string } {
  const name = args.skill;
  const extra = args.arguments;
  if (
    typeof name !== "string" ||
    name.length > NAME_MAX ||
    (extra !== undefined && (typeof extra !== "string" || extra.length > ARGUMENT_MAX))
  ) {
    return { code: "input-invalid" };
  }
  const skill = name.trim().replace(/^\//u, "");
  if (!skills.includes(skill)) return { code: "skill-not-allowed" };
  // The prompt invokes the skill by its name, so it must be a plain one: letters and digits joined
  // by single hyphens or underscores. Providers strip trailing punctuation ("review." runs "review").
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/iu.test(skill)) return { code: "skill-name-invalid" };
  const trimmed = typeof extra === "string" ? extra.trim() : "";
  // Arguments are read back as words, so they must have some: "!" alone is silent.
  if (trimmed !== "" && normalizeSpoken(trimmed) === "") return { code: "input-invalid" };
  // Only the allowed skill runs: arguments naming another would run it too.
  if (namesASkill(trimmed)) return { code: "prompt-names-a-skill" };
  return {
    prompt: trimmed === "" ? `/${skill}` : `/${skill} ${trimmed}`,
    name: skill,
    arguments: trimmed,
  };
}

/** Whether a description adds to its label: one that repeats it is not read. */
function saysMore(option: { readonly label: string; readonly description: string }): boolean {
  const spoken = normalizeSpoken(option.description);
  return spoken !== "" && spoken !== normalizeSpoken(field("optionLabel", option.label));
}

/** Text in quotes, ending in a full stop unless it already ends a sentence. */
function quoted(text: string, end = true): string {
  const body = `'${text}'`;
  return end && !/[.!?]$/u.test(text.trimEnd()) ? `${body}.` : body;
}

function closed(sentence: string): string {
  return `${sentence} ${READ_BACK_CLOSING}`;
}

/**
 * Whether a voice-launched prompt could invoke a skill. Providers trigger skills with a currency
 * sign or a slash, each with its own token rules, so any currency sign or slash refuses: a list of
 * forms kept leaking ("$2kn", "€1.5", "，/review"). The skill run's own `/name` is added after.
 */
export function namesASkill(text: string): boolean {
  return /[\p{Sc}/]/u.test(text);
}

/**
 * Whether two machines' launch leads ("on <machine> in <project>") could run into each other: the
 * same spoken name, or one being the other plus " in …".
 */
export function machineLeadsClash(mine: string, theirs: string): boolean {
  const a = normalizeSpoken(field("machine", mine));
  const b = normalizeSpoken(field("machine", theirs));
  // "in" may also end the longer name ("Studio In" + "Web" vs "Studio" + "In Web").
  const runsInto = (x: string, y: string) => y === `${x} in` || y.startsWith(`${x} in `);
  return a === b || runsInto(a, b) || runsInto(b, a);
}
