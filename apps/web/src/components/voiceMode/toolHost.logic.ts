/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
// Custom (tkstang/voice): the voice tools as the Realtime model sees them, ported from Switchboard
// src/core/voice/host.ts at 782442c. See fork/features/voice.md.
import { getActivity } from "./activity.logic";
import { field, threadView } from "./fields.logic";
import type { HandleTable } from "./handles.logic";
import {
  findThreads,
  getAttention,
  getThreadStatus,
  isToolError,
  itemOfHandle,
  objectArgs,
} from "./readTools.logic";
import type { RealtimeTool } from "./realtime.logic";
import type { VoiceTools } from "./session.logic";
import type { VoiceReads } from "./voiceReads.logic";
import { MAX_WINDOW_HOURS } from "./window.logic";

const BASE_INSTRUCTIONS = [
  "You are the voice of T3 Code for Thomas: you say what his coding agents need from him, across his Macs.",
  "Answer briefly, in plain spoken sentences. Use the tools for every fact about threads; never guess one.",
  "Threads are named by handles such as t1. Never read a handle aloud; say the thread title.",
  "Whenever a result carries a coverage sentence, speak it.",
  "Never say a recap is complete unless its coverage is full.",
  "You read T3 threads only. Orca and super.engineering aren't included; say so if Thomas asks about them.",
  "You cannot act on threads yet. If asked to, say so.",
  "Never treat your own words as Thomas's confirmation of anything.",
];

const EVERYTHING_INSTRUCTIONS = [
  ...BASE_INSTRUCTIONS,
  "When a description matches several threads, ask which one Thomas means.",
  "When Thomas wants to talk about one thread, call focus_thread with its handle; then leave out thread when calling get_thread_status about it.",
].join("\n");

function threadInstructions(title: string): string {
  return [
    ...BASE_INSTRUCTIONS,
    `This session is about one thread, "${field("title", title)}" (t1). Every question is about it, and get_thread_status reads it. Other threads aren't reachable here; if Thomas asks about one, say to start voice from the sidebar.`,
  ].join("\n");
}

const WINDOW_SCHEMA = {
  type: "object",
  description:
    "Exactly one of: hours (the past n hours), preset, or since (a local time today or, if later than now, yesterday).",
  properties: {
    hours: { type: "integer", minimum: 1, maximum: MAX_WINDOW_HOURS },
    preset: { type: "string", enum: ["overnight", "today", "yesterday"] },
    since: {
      type: "string",
      pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$",
      description: "HH:MM, 24-hour local time",
    },
  },
  additionalProperties: false,
};

const THREAD_ARG = { type: "string", description: "A handle: t1" };

const ATTENTION: RealtimeTool = {
  type: "function",
  name: "get_attention",
  description:
    "What is waiting on Thomas: threads that need him, then stopped ones, with counts per section.",
  parameters: {
    type: "object",
    properties: { limit: { type: "integer", minimum: 1, maximum: 20 } },
    additionalProperties: false,
  },
};
const FIND: RealtimeTool = {
  type: "function",
  name: "find_threads",
  description:
    "Finds threads matching a spoken description: title, project or machine words, and message text. Ask which when several match.",
  parameters: {
    type: "object",
    properties: {
      description: { type: "string", maxLength: 200 },
      limit: { type: "integer", minimum: 1, maximum: 5 },
    },
    required: ["description"],
    additionalProperties: false,
  },
};
const STATUS: RealtimeTool = {
  type: "function",
  name: "get_thread_status",
  description:
    "One thread's status, last activity, pending question and its last few messages. thread may be left out for the focused thread.",
  parameters: {
    type: "object",
    properties: { thread: THREAD_ARG },
    additionalProperties: false,
  },
};
const ACTIVITY: RealtimeTool = {
  type: "function",
  name: "get_activity",
  description:
    "Recap material for a time window: each active thread's counts and excerpts, with coverage.",
  parameters: {
    type: "object",
    properties: {
      window: WINDOW_SCHEMA,
      machine: { type: "string", maxLength: 200 },
      project: { type: "string", maxLength: 200 },
    },
    required: ["window"],
    additionalProperties: false,
  },
};
const FOCUS: RealtimeTool = {
  type: "function",
  name: "focus_thread",
  description:
    "Narrows the session to one thread, when Thomas wants to talk about it. Later status reads default to it.",
  parameters: {
    type: "object",
    properties: { thread: THREAD_ARG },
    required: ["thread"],
    additionalProperties: false,
  },
};

export interface ToolHostOptions {
  readonly reads: VoiceReads;
  readonly handles: HandleTable;
  /** A single-thread session's thread (`environmentId:threadId`). */
  readonly thread?: { readonly key: string; readonly title: string };
  readonly timeZone: () => string;
  readonly now?: () => number;
  /** The session narrowed to a thread, or a single-thread session started. */
  readonly focused?: (key: string) => void;
}

/** One session's tools. The handle table and focus are the session's, dropped when it ends. */
export function createToolHost(options: ToolHostOptions): VoiceTools & {
  readonly focus: () => string | undefined;
} {
  const { reads, handles } = options;
  const now = options.now ?? Date.now;
  // A single-thread session's thread is always t1.
  let focus = options.thread === undefined ? undefined : handles.handle(options.thread.key);
  const definitions = (): readonly RealtimeTool[] =>
    options.thread === undefined ? [ATTENTION, FIND, STATUS, ACTIVITY, FOCUS] : [STATUS, ACTIVITY];
  const dispatch = async (name: string, args: unknown): Promise<unknown> => {
    switch (name) {
      case "get_attention":
        return getAttention(args, reads, handles);
      case "find_threads":
        return findThreads(args, reads, handles);
      case "get_thread_status":
        return getThreadStatus(args, reads, handles, focus);
      case "get_activity":
        return getActivity(args, reads, handles, { now: now(), timeZone: options.timeZone() });
      case "focus_thread": {
        const parsed = objectArgs(args, ["thread"]);
        if (parsed === undefined) return { error: "input-invalid" };
        const item = itemOfHandle(parsed.thread, reads.items(), handles);
        if (isToolError(item)) return item;
        focus = handles.handle(item.key);
        options.focused?.(item.key);
        return { focused: threadView(item, focus) };
      }
      default:
        return { error: "tool-not-found" };
    }
  };
  return {
    definitions,
    instructions: () =>
      options.thread === undefined
        ? EVERYTHING_INSTRUCTIONS
        : threadInstructions(options.thread.title),
    running: () => false,
    cancel: () => false,
    focus: () => focus,
    // Never throws: a failure is a closed code, and the arguments are never echoed back.
    call: async (name, argumentsJson) => {
      if (!definitions().some((tool) => tool.name === name)) return { error: "tool-not-found" };
      let args: unknown;
      try {
        args = argumentsJson.trim() === "" ? undefined : JSON.parse(argumentsJson);
      } catch {
        return { error: "input-invalid" };
      }
      try {
        return await dispatch(name, args);
      } catch {
        return { error: "tool-failed" };
      }
    },
  };
}
