// Custom (tkstang/voice): ported from Switchboard src/core/voice/fields.ts at 782442c.
import { redact } from "./redact.logic";
import type { VoiceQuestion, VoiceThreadItem, VoiceThreadKind } from "./voiceReads.logic";

/**
 * The field allowlist: the only text a voice tool result may carry, each field bounded and
 * redacted. No tool output, commands, diffs, attachments, request contents, IDs, URLs or tokens;
 * threads are named by per-session handles.
 */

/** One text field's bounds, in characters. */
export interface FieldBound {
  /** Each value. */
  readonly limit: number;
  /** How many values per thread, newest first (excerpts). */
  readonly perThread?: number;
  /** All values of this field in one result together. */
  readonly total?: number;
  /** How much is read before redaction and the limit (a skill answer). */
  readonly read?: number;
}

/** The §9 table, one row per model-facing text field. */
export const FIELDS = {
  title: { limit: 200 },
  project: { limit: 200 },
  /** An environment's label: free text, so redacted like every other field. */
  machine: { limit: 200 },
  question: { limit: 1_000 },
  optionLabel: { limit: 200 },
  optionDescription: { limit: 400 },
  /** A launched skill's final message, read aloud when its thread finishes. */
  skillAnswer: { limit: 2_000, read: 8_000 },
  /** `get_thread_status`: the last 3 user or assistant messages. */
  statusExcerpt: { limit: 400, perThread: 3, total: 1_200 },
  /** `get_activity`: the last 2 assistant messages per thread, per call. */
  activityExcerpt: { limit: 300, perThread: 2, total: 6_000 },
} as const satisfies Record<string, FieldBound>;

export type TextField = keyof typeof FIELDS;

/** One model-facing text value: redacted, then within its field's limit. */
export function field(name: TextField, text: string): string {
  return redact(text, FIELDS[name].limit);
}

/** A thread as a tool result names it: handle, never a T3 ID or URL. */
export interface ThreadView {
  /** The per-session handle (`t1`, `t2`, …). */
  readonly handle: string;
  readonly title: string;
  readonly project?: string;
  readonly machine: string;
  /** Closed set: not masked. */
  readonly status: VoiceThreadKind;
  /** When the current wait or state began, when the runtime said. */
  readonly since?: string;
}

export function threadView(item: VoiceThreadItem, handle: string): ThreadView {
  return {
    handle,
    title: field("title", item.title),
    ...(item.project === undefined ? {} : { project: field("project", item.project) }),
    machine: field("machine", item.machine),
    status: item.kind,
    ...(item.since === undefined ? {} : { since: item.since }),
  };
}

export interface QuestionView {
  readonly text: string;
  readonly options: readonly {
    readonly label: string;
    readonly description?: string;
  }[];
  readonly multiSelect: boolean;
  readonly allowFreeText: boolean;
}

export function questionView(question: VoiceQuestion): QuestionView {
  return {
    text: field("question", question.text),
    options: question.options.map((option) => ({
      label: field("optionLabel", option.label),
      ...(option.description === ""
        ? {}
        : { description: field("optionDescription", option.description) }),
    })),
    multiSelect: question.multiSelect,
    allowFreeText: question.allowFreeText,
  };
}

/** A user or assistant message, as an excerpt. */
export interface ExcerptView {
  readonly role: "user" | "assistant";
  readonly at: string;
  readonly text: string;
}

export interface ExcerptSource {
  readonly role: "user" | "assistant";
  readonly at: string;
  readonly text: string;
}

/**
 * The newest `perThread` messages, oldest first, each redacted to the
 * field's limit, drawn from `budget` (the field's `total` across one
 * result). An excerpt the budget can't hold is clipped to what is left,
 * and nothing is added once it is spent.
 */
export function excerpts(
  name: "statusExcerpt" | "activityExcerpt",
  messages: readonly ExcerptSource[],
  budget: ExcerptBudget,
): ExcerptView[] {
  const bound = FIELDS[name];
  const newest = messages.slice(-bound.perThread).toReversed();
  const out: ExcerptView[] = [];
  for (const message of newest) {
    if (budget.remaining <= 0) {
      break;
    }
    const text = redact(message.text, Math.min(bound.limit, budget.remaining));
    budget.remaining -= text.length;
    out.push({ role: message.role, at: message.at, text });
  }
  return out.toReversed();
}

/** What is left of an excerpt field's `total` in one result. */
export interface ExcerptBudget {
  remaining: number;
}

export function excerptBudget(name: "statusExcerpt" | "activityExcerpt"): ExcerptBudget {
  return { remaining: FIELDS[name].total };
}
