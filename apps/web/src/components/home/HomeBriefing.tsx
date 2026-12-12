/* oxlint-disable t3code/no-untranslated-copy -- English-only fork */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  ORCHESTRATION_V2_WS_METHODS,
  type EnvironmentId,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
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
import { latestBriefing } from "./homePage.logic";

// Read only a bounded window on Home. The existing shell tells us when the answer is ready.
// No chat subscription, visit mark, local transcript cache or Switchboard credentials.
const briefingQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "home-briefing",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  staleTimeMs: 0,
  idleTtlMs: 0,
  refreshTrigger: ({ environmentId, input }) => {
    const shell = environmentThreadShells.quietThreadShellAtom(
      scopeThreadRef(environmentId, input.threadId),
    );
    return Atom.make((get) => {
      const run = get(shell)?.latestRun;
      return run?.completedAt ? run.runId : null;
    });
  },
});

export function HomeBriefing(props: {
  feeds: ReadonlyArray<{ environmentId: EnvironmentId; tasks: ReadonlyArray<ScheduledTask> }>;
  loading: boolean;
  environmentLabel: (id: EnvironmentId) => string | null;
  openThread: (id: EnvironmentId, threadId: ThreadId) => void;
}) {
  const sources = props.feeds.flatMap(({ environmentId, tasks }) =>
    tasks.flatMap((task) =>
      task.threadId &&
      task.threadMode === "fresh_session" &&
      task.schedule.type === "fixed_time" &&
      task.prompt.startsWith("[T3 Home briefing v1]\n")
        ? [{ environmentId, threadId: task.threadId, task }]
        : [],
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
            : props.loading
              ? "Loading briefing…"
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
  const [sending, setSending] = useState(false);
  const [dispatchError, setDispatchError] = useState(false);
  const target =
    tasks.find((t) => t.enabled && !t.blockedByPolicy) ?? tasks.find((t) => !t.blockedByPolicy);
  const last = tasks.reduce((a, b) => ((a.lastRunAt ?? "") > (b.lastRunAt ?? "") ? a : b));
  const next = tasks
    .flatMap((t) => (t.enabled && !t.blockedByPolicy && t.nextRunAt ? [t.nextRunAt] : []))
    .sort()[0];
  const busy =
    sending ||
    tasks.some((t) => t.lastRunStatus === "running") ||
    (shell?.latestRun != null && shell.latestRun.completedAt === null) ||
    (report?.working ?? false);
  const refresh = async () => {
    if (busy || !target || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    setSending(true);
    setDispatchError(false);
    try {
      const result = await runNow({ environmentId, input: { id: target.id } });
      setDispatchError(result._tag === "Failure" || result.value.task.lastRunStatus === "failed");
    } finally {
      setSending(false);
    }
  };
  const notice = busy
    ? "Refreshing…"
    : dispatchError || last.lastRunStatus === "failed"
      ? "Couldn’t start the latest refresh."
      : query.error
        ? "Couldn’t load the latest briefing."
        : report?.failed
          ? "The latest run didn’t return a briefing."
          : !report?.answer
            ? query.isPending
              ? "Loading briefing…"
              : "No completed briefing yet."
            : null;
  return (
    <section className="min-w-0 rounded-lg border bg-card lg:col-span-2">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2">
        <h2 className="text-sm font-medium">Your briefing</h2>
        <span className="mr-auto text-xs text-muted-foreground">
          {report?.answer && (
            <time dateTime={report.answer.at}>Updated {localTime(report.answer.at)}</time>
          )}
          {next && (
            <span>
              {report?.answer ? " · " : ""}Next {localTime(next)}
            </span>
          )}
          {!next && " · Schedule paused"}
        </span>
        <Button variant="ghost" size="compact" onClick={onOpen}>
          {label ? `Open thread · ${label}` : "Open thread"}
        </Button>
        <Button
          variant="outline"
          size="compact"
          disabled={!canRun || !target || busy || query.isPending}
          onClick={() => void refresh()}
        >
          <RefreshCwIcon className={busy ? "motion-safe:animate-spin" : ""} />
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
      {report?.answer && (
        <div className="space-y-2 px-3 py-3 text-sm">
          {report.answer.lines.map((line) => {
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
