/* oxlint-disable t3code/no-untranslated-copy -- English-only fork */
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcQueryAtomFamily,
  isAtomCommandOutcomeUnknown,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  ORCHESTRATION_V2_WS_METHODS,
  type EnvironmentId,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { type FeedCoverage, latestBriefing } from "./homePage.logic";

function isBriefing(task: ScheduledTask) {
  return (
    task.threadMode === "fresh_session" &&
    task.schedule.type === "fixed_time" &&
    task.prompt.startsWith("[T3 Home briefing v1]\n")
  );
}

function answerKey(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  tasks: readonly ScheduledTask[],
) {
  return JSON.stringify([environmentId, threadId, tasks.map((t) => t.id).sort()]);
}

// Read only a bounded window on Home. The existing shell tells us when the answer is ready.
// No chat subscription, visit mark, local transcript cache or Switchboard credentials.
const briefingQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "home-briefing",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  staleTimeMs: 0,
  idleTtlMs: 0,
  onAnswer: ({ environmentId, input }, projection, registry) =>
    Effect.sync(() => {
      const live = registry.get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
      const tasks = AsyncResult.getOrElse(live, () => null)?.tasks.filter(
        (t) => t.threadId === input.threadId && isBriefing(t),
      );
      if (!tasks?.length) return;
      const { answer } = latestBriefing(projection, tasks);
      if (answer)
        registry.set(recentAnswer(answerKey(environmentId, input.threadId, tasks)), answer);
    }),
  refreshTrigger: ({ environmentId, input }) => {
    const shell = environmentThreadShells.quietThreadShellAtom(
      scopeThreadRef(environmentId, input.threadId),
    );
    return Atom.make((get) => {
      const run = get(shell)?.latestRun;
      return run ? JSON.stringify([run.runId, run.status, run.completedAt]) : null;
    });
  },
});

// A long turn may push the preceding briefing out of the server's bounded window.
// Keep only the parsed answer in memory, scoped to the same thread and schedules.
const recentAnswer = Atom.family((key: string) =>
  Atom.make<ReturnType<typeof latestBriefing>["answer"]>(null).pipe(
    Atom.setIdleTTL(15 * 60_000),
    Atom.withLabel(`home-briefing-answer:${key}`),
  ),
);

export function HomeBriefing(props: {
  feeds: ReadonlyArray<{ environmentId: EnvironmentId; tasks: ReadonlyArray<ScheduledTask> }>;
  coverage: FeedCoverage;
  environmentLabel: (id: EnvironmentId) => string | null;
  openThread: (id: EnvironmentId, threadId: ThreadId) => void;
}) {
  const sources = props.feeds.flatMap(({ environmentId, tasks }) =>
    tasks.flatMap((task) =>
      task.threadId && isBriefing(task) ? [{ environmentId, threadId: task.threadId, task }] : [],
    ),
  );
  const source = sources[0];
  const ambiguous = sources.some(
    (s) => s.environmentId !== source?.environmentId || s.threadId !== source.threadId,
  );
  if (!source || ambiguous) {
    return (
      <section className="rounded-lg border bg-card px-3 py-2 lg:col-span-2">
        <h2 className="text-sm font-medium">Your briefing</h2>
        <p className="text-xs text-muted-foreground" role="status">
          {ambiguous
            ? "Multiple briefing threads found. Check Scheduled tasks before refreshing."
            : props.coverage.kind === "loading" ||
                (props.coverage.kind === "partial" && props.coverage.loading.length > 0)
              ? "Loading briefing…"
              : props.coverage.kind === "complete"
                ? "No Home briefing schedule found."
                : "Briefing unavailable. Check the connection to the machine running the briefing."}
        </p>
      </section>
    );
  }
  return (
    <BriefingPanel
      key={JSON.stringify([source.environmentId, source.threadId])}
      environmentId={source.environmentId}
      threadId={source.threadId}
      label={props.environmentLabel(source.environmentId)}
      tasks={sources.map((s) => s.task)}
      onOpen={() => props.openThread(source.environmentId, source.threadId)}
    />
  );
}

function BriefingPanel({
  environmentId,
  threadId,
  label,
  tasks,
  onOpen,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  label: string | null;
  tasks: readonly ScheduledTask[];
  onOpen: () => void;
}) {
  const canRun = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow);
  const shell = useQuietThreadShell(scopeThreadRef(environmentId, threadId));
  const query = useEnvironmentQuery(
    briefingQuery({
      environmentId,
      input: { threadId, fields: ["runs", "messages"], acceptPrunedOffWindowMessages: true },
    }),
  );
  const report = query.data ? latestBriefing(query.data, tasks) : null;
  const saved = useAtomValue(recentAnswer(answerKey(environmentId, threadId, tasks)));
  const answer = report?.answer ?? saved;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ at: string | null; message: string } | null>(null);
  const last = tasks.reduce((a, b) => ((a.lastRunAt ?? "") > (b.lastRunAt ?? "") ? a : b));
  // Use the most recent slot for manual refresh. All slots share the same prompt.
  const allowed = tasks.filter((t) => !t.blockedByPolicy);
  const target =
    allowed.includes(last) && last.enabled ? last : (allowed.find((t) => t.enabled) ?? allowed[0]);
  const next = tasks
    .flatMap((t) => (t.enabled && !t.blockedByPolicy && t.nextRunAt ? [t.nextRunAt] : []))
    .sort()[0];
  const held = report?.held || last.lastRunError?.includes("held in the thread queue");
  const waiting =
    shell?.hasPendingApprovals ||
    shell?.hasPendingUserInput ||
    shell?.latestRun?.status === "waiting";
  const busy =
    sending ||
    tasks.some((t) => t.lastRunStatus === "running") ||
    (shell?.latestRun != null && shell.latestRun.completedAt === null) ||
    (!query.error && report?.working);
  const refresh = async () => {
    if (
      busy ||
      held ||
      waiting ||
      query.isPending ||
      !target ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return;
    setSending(true);
    setError(null);
    const result = await runNow({ environmentId, input: { id: target.id } });
    if (result._tag === "Failure") {
      setError({
        at: last.lastRunAt,
        message: isAtomCommandOutcomeUnknown(result)
          ? "Connection lost. Check the thread to see whether the refresh started."
          : "Couldn’t start the refresh.",
      });
    } else if (result.value.task.lastRunStatus === "failed") {
      setError({ at: result.value.task.lastRunAt, message: "The latest refresh failed." });
    } else {
      // The dispatch reply can beat the shell event. Read the newly queued run before
      // enabling another click, even if this thread wasn't in the last shell snapshot.
      query.refresh();
    }
    setSending(false);
  };
  const failed =
    last.lastRunStatus === "failed" && (!answer || !last.lastRunAt || answer.at < last.lastRunAt);
  function statusMessage() {
    if (query.error) return "Couldn’t load the latest briefing.";
    if (held) return "A briefing is on hold. Open the thread to resume or remove it.";
    if (waiting) return "Open the briefing thread to respond to the agent.";
    if (busy) return "Refreshing…";
    if (failed) return "The latest refresh failed. Open the thread for details.";
    if (error && error.at === last.lastRunAt) return error.message;
    if (report?.failed) return "The latest run didn’t return a briefing.";
    if (answer) return null;
    return query.isPending
      ? "Loading briefing…"
      : "No briefing in recent history. Refresh to generate one.";
  }
  const notice = statusMessage();
  return (
    <section className="min-w-0 rounded-lg border bg-card lg:col-span-2">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2">
        <h2 className="text-sm font-medium">Your briefing</h2>
        <span className="mr-auto text-xs text-muted-foreground">
          {answer && <time dateTime={answer.at}>Updated {localTime(answer.at)}</time>}
          {next && (
            <span>
              {answer ? " · " : ""}Next {localTime(next)}
            </span>
          )}
          {!next && (
            <span>
              {answer ? " · " : ""}
              {target ? "Schedule paused" : "Blocked by policy"}
            </span>
          )}
        </span>
        <Button variant="ghost" size="compact" onClick={onOpen}>
          {label ? `Open thread · ${label}` : "Open thread"}
        </Button>
        <Button
          variant="outline"
          size="compact"
          disabled={!canRun || !target || busy || waiting || held || query.isPending}
          onClick={() => void refresh()}
        >
          <RefreshCwIcon className={busy && !waiting && !held ? "motion-safe:animate-spin" : ""} />
          Refresh briefing
        </Button>
      </header>
      {notice && (
        <div role="status" className="px-3 py-2 text-xs text-muted-foreground">
          {notice}{" "}
          {query.error && (
            <button className="underline" type="button" onClick={query.refresh}>
              Retry loading
            </button>
          )}
        </div>
      )}
      {answer && (
        <div className="space-y-2 px-3 py-3 text-sm">
          {answer.lines.map((line) => {
            const parts = /^(Next|Waiting|Progress|Coverage)\b[:\s–—-]*(.*)/i.exec(line);
            return (
              <div
                key={line}
                className={`grid grid-cols-[5rem_1fr] gap-2 ${parts?.[1] === "Coverage" ? "text-xs text-muted-foreground" : ""}`}
              >
                <span className="font-medium">{parts?.[1]}</span>
                <span className="min-w-0 wrap-anywhere">{parts?.[2] ?? line}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function localTime(iso: string) {
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
