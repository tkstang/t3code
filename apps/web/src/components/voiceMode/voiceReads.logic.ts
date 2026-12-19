// Custom (tkstang/voice): what voice's read tools read, as plain data built from T3's shells and
// thread projections. See fork/features/voice.md.
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { deriveWaitingForYou } from "../home/homePage.logic";

/** Home's waiting reasons, then working and quiet. */
export type VoiceThreadKind =
  | "approval"
  | "input"
  | "request"
  | "failed"
  | "limited"
  | "finished"
  | "working"
  | "quiet";

/** Needs the user to answer or approve. */
export const NEEDS_YOU: ReadonlySet<VoiceThreadKind> = new Set(["approval", "input", "request"]);

export interface VoiceThreadItem {
  /** `environmentId:threadId`, the handle table's key. */
  readonly key: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly project?: string;
  /** The environment's sidebar name. */
  readonly machine: string;
  readonly kind: VoiceThreadKind;
  /** When the current wait began, for a waiting thread. */
  readonly since?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly latestRunCompletedAt?: string;
}

export interface VoiceMachine {
  readonly environmentId: string;
  readonly label: string;
  readonly connected: boolean;
  /** Normally off (a laptop that sleeps): not named as a gap. */
  readonly expectedOffline: boolean;
}

export interface VoiceQuestion {
  readonly id: string;
  /** A short label for the question, as T3's card shows it. */
  readonly header: string;
  readonly text: string;
  readonly options: readonly {
    readonly label: string;
    readonly description: string;
    /** What an answer sends for this option, when it differs from the label. */
    readonly value?: string;
  }[];
  readonly multiSelect: boolean;
  readonly allowFreeText: boolean;
  readonly required: boolean;
  readonly minSelections?: number;
}

export interface VoiceMessage {
  readonly role: "user" | "assistant";
  readonly at: string;
  readonly text: string;
}

/** One thread's projection, reduced to what the read tools use. */
export interface VoiceThreadState {
  /** User and assistant prose, oldest first, without automatic messages. */
  readonly messages: readonly VoiceMessage[];
  readonly runs: readonly {
    readonly ordinal: number;
    readonly userMessageId: string;
    readonly completedAt?: string;
  }[];
  readonly questions: readonly { readonly createdAt: string; readonly resolvedAt?: string }[];
  readonly items: readonly {
    readonly type: string;
    /** When it started, or last changed (later, so never too early). */
    readonly at: string;
    readonly messageId?: string;
    /** A collapsed group of work items: what it hides isn't here. */
    readonly collapsed: boolean;
  }[];
  readonly pending?:
    | {
        readonly kind: "question";
        readonly requestId: string;
        /** False when the run can't take an answer any more (`not_resumable`). */
        readonly answerable: boolean;
        readonly questions: readonly VoiceQuestion[];
      }
    | { readonly kind: "needs-you-in-app" };
}

export type VoiceReadFailure = "thread-unavailable";

export interface VoiceSearchMatch {
  readonly threadId: string;
}

/** The page's reads, behind one interface so the tools are tested without T3. */
export interface VoiceReads {
  items(): readonly VoiceThreadItem[];
  machines(): readonly VoiceMachine[];
  /** One `getThreadProjection` read: no subscription, no visit. */
  read(environmentId: string, threadId: string): Promise<VoiceThreadState | VoiceReadFailure>;
  /** T3's message search on one environment. */
  search(
    environmentId: string,
    query: string,
  ): Promise<readonly VoiceSearchMatch[] | "unavailable">;
}

export const threadItemKey = (environmentId: string, threadId: string) =>
  `${environmentId}:${threadId}`;

const isoOrUndefined = (value: string | null | undefined) => value ?? undefined;

/** Every live thread, classified by Home's rules; working and quiet threads after. */
export function voiceThreadItems(
  shells: readonly EnvironmentThreadShell[],
  context: {
    readonly now: string;
    readonly projectTitle: (environmentId: string, projectId: string) => string | undefined;
    readonly machine: (environmentId: string) => string;
  },
): VoiceThreadItem[] {
  const waiting = new Map(
    deriveWaitingForYou(shells, { now: context.now }).map((item) => [
      threadItemKey(item.environmentId, item.threadId),
      item,
    ]),
  );
  return shells
    .filter((shell) => shell.archivedAt == null && shell.deletedAt == null)
    .map((shell) => {
      const key = threadItemKey(shell.environmentId, shell.id);
      const wait = waiting.get(key);
      const status = resolveThreadListRowStatus(shell);
      const kind: VoiceThreadKind =
        wait?.reason ??
        (status === "preparing" || status === "working" || status === "waiting"
          ? "working"
          : "quiet");
      const project = context.projectTitle(shell.environmentId, shell.projectId);
      const completed = isoOrUndefined(shell.latestRun?.completedAt);
      return {
        key,
        environmentId: shell.environmentId,
        threadId: shell.id,
        title: shell.title,
        ...(project === undefined ? {} : { project }),
        machine: context.machine(shell.environmentId),
        kind,
        ...(wait?.since == null ? {} : { since: wait.since }),
        createdAt: shell.createdAt,
        updatedAt: shell.updatedAt,
        ...(completed === undefined ? {} : { latestRunCompletedAt: completed }),
      };
    });
}

const iso = (value: DateTime.Utc | null | undefined) =>
  value == null ? undefined : DateTime.formatIso(value);

/** The projection as the read tools see it. */
export function voiceThreadState(projection: OrchestrationV2ThreadProjection): VoiceThreadState {
  const messages = projection.messages
    .filter(
      (message) =>
        (message.role === "user" || message.role === "assistant") &&
        message.notification === undefined &&
        message.delegatedCompletion === undefined &&
        message.workflowScript !== true &&
        message.text.trim() !== "",
    )
    .map((message) => ({
      role: message.role as "user" | "assistant",
      at: DateTime.formatIso(message.createdAt),
      text: message.text,
    }))
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const pending = derivePendingThreadRequests(projection);
  const question = pending.userInputs[0];
  return {
    messages,
    runs: projection.runs.map((run) => {
      const completedAt = iso(run.completedAt);
      return {
        ordinal: run.ordinal,
        userMessageId: run.userMessageId,
        ...(completedAt === undefined ? {} : { completedAt }),
      };
    }),
    questions: projection.runtimeRequests
      .filter((request) => request.kind === "user_input")
      .map((request) => {
        const resolvedAt = iso(request.resolvedAt);
        return {
          createdAt: DateTime.formatIso(request.createdAt),
          ...(resolvedAt === undefined ? {} : { resolvedAt }),
        };
      }),
    items: projection.turnItems.map((item) => ({
      type: item.type,
      at: DateTime.formatIso(item.startedAt ?? item.updatedAt),
      ...(item.type === "user_message" ? { messageId: item.messageId } : {}),
      collapsed: item.deferredWork !== undefined,
    })),
    ...(question !== undefined
      ? {
          pending: {
            kind: "question" as const,
            requestId: question.requestId,
            answerable: question.responseCapability !== "not_resumable",
            questions: question.questions.map((entry) => ({
              id: entry.id,
              header: entry.header,
              text: entry.question,
              options: entry.options.map((option) => ({
                label: option.label,
                description: option.description,
                ...(option.value === undefined ? {} : { value: option.value }),
              })),
              multiSelect: entry.multiSelect,
              allowFreeText: entry.allowCustomAnswer !== false,
              required: entry.required !== false,
              ...(entry.minSelections === undefined ? {} : { minSelections: entry.minSelections }),
            })),
          },
        }
      : pending.approvals.length > 0
        ? { pending: { kind: "needs-you-in-app" as const } }
        : {}),
  };
}

/** Everything an answer depends on: the same request with this signature is the same question. */
export function questionSignature(state: VoiceThreadState): string | undefined {
  const pending = state.pending;
  if (pending?.kind !== "question" || !pending.answerable) return undefined;
  return JSON.stringify([pending.requestId, pending.questions]);
}
