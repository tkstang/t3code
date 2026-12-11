import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { type ReactNode, useEffect, useState } from "react";

import { isElectron } from "../../env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { Badge } from "../ui/badge";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  type AutomationRunItem,
  deriveOpenPullRequests,
  deriveRecentAutomationRuns,
  deriveWaitingForYou,
  formatAgo,
  type OpenPullRequestItem,
  type PullRequestAttention,
  type WaitingItem,
  type WaitingReason,
} from "./homePage.logic";
import { HOME_SHORTCUT_LABEL, readOpenHomeOnStart, writeOpenHomeOnStart } from "./homePreferences";

const scheduledTasksByEnvironmentAtom = environmentAtomList(
  "home-scheduled-tasks",
  (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

/** Re-render once a minute so relative times and snooze ends stay current. */
function useMinuteClock(): string {
  const [now, setNow] = useState(() => new Date().toISOString());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a wall clock for relative labels
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date().toISOString()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const WAITING_LABEL: Record<WaitingReason, string> = {
  approval: "Approval",
  input: "Question",
  request: "Guest message",
  failed: "Failed",
  limited: "Usage limit",
  finished: "Unread result",
};

const WAITING_VARIANT: Record<WaitingReason, "warning" | "error" | "info" | "secondary"> = {
  approval: "warning",
  input: "warning",
  request: "warning",
  failed: "error",
  limited: "error",
  finished: "info",
};

const PR_LABEL: Record<PullRequestAttention, string> = {
  failing: "Checks failing",
  "changes-requested": "Changes requested",
  conflicting: "Conflicts",
  rebase: "Needs rebase",
  pending: "Checks running",
  "review-required": "Review required",
  ready: "Checks passing",
  approved: "Approved",
  unknown: "Not synced",
};

const PR_VARIANT: Record<PullRequestAttention, "error" | "warning" | "success" | "secondary"> = {
  failing: "error",
  "changes-requested": "warning",
  conflicting: "warning",
  rebase: "warning",
  pending: "secondary",
  "review-required": "secondary",
  ready: "success",
  approved: "success",
  unknown: "secondary",
};

export function HomePage() {
  const gt = useGT();
  const navigate = useNavigate();
  const now = useMinuteClock();
  const nowMs = Date.parse(now);
  const threads = useVisibleThreadShells();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const [openOnStart, setOpenOnStart] = useState(readOpenHomeOnStart);

  const connectedIds = environments.flatMap((environment) =>
    environment.connection.phase === "connected" && environment.serverConfig !== null
      ? [environment.environmentId]
      : [],
  );
  const taskQueries = useAtomValue(
    scheduledTasksByEnvironmentAtom(environmentIdsKey(connectedIds)),
  );
  const tasksByEnvironment = connectedIds.flatMap((environmentId, index) => {
    const query = taskQueries[index];
    const data = query === undefined ? null : AsyncResult.getOrElse(query, () => null);
    return data === null ? [] : [{ environmentId, tasks: data.tasks }];
  });

  const waiting = deriveWaitingForYou(threads, { now });
  const pullRequests = deriveOpenPullRequests(threads);
  const runs = deriveRecentAutomationRuns(tasksByEnvironment, { limit: 12 });

  const projectTitle = (environmentId: EnvironmentId, projectId: string) =>
    projects.find((p) => p.environmentId === environmentId && p.id === projectId)?.title ?? null;
  const environmentLabel = (environmentId: EnvironmentId) =>
    environments.length > 1
      ? (environments.find((e) => e.environmentId === environmentId)?.label ?? null)
      : null;
  const openThread = (environmentId: EnvironmentId, threadId: ThreadId) =>
    void navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } });

  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="flex-1 truncate text-sm font-medium">
          <T>Home</T>
        </h1>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={openOnStart}
            onChange={(event) => {
              writeOpenHomeOnStart(event.target.checked);
              setOpenOnStart(event.target.checked);
            }}
          />
          <T>Open on start</T>
        </label>
        <span className="text-xs text-muted-foreground">{HOME_SHORTCUT_LABEL}</span>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto grid max-w-6xl gap-4 p-4 lg:grid-cols-2">
          <HomePanel
            title={gt`Waiting for you`}
            count={waiting.length}
            empty={gt`Nothing is waiting on you.`}
            className="lg:col-span-2"
          >
            {waiting.map((item) => (
              <WaitingRow
                key={`${item.environmentId}:${item.threadId}`}
                item={item}
                project={projectTitle(item.environmentId, item.projectId)}
                environment={environmentLabel(item.environmentId)}
                nowMs={nowMs}
                onOpen={() => openThread(item.environmentId, item.threadId)}
              />
            ))}
          </HomePanel>
          <HomePanel
            title={gt`Open pull requests`}
            count={pullRequests.length}
            empty={gt`No open pull requests are linked to a thread.`}
          >
            {pullRequests.map((item) => (
              <PullRequestRow
                key={item.key}
                item={item}
                onOpenThread={openThread}
                onOpenPullRequest={() =>
                  void navigate({
                    to: "/pull-requests",
                    search: { involvement: "all", state: "open", selectedUrl: item.url },
                  })
                }
              />
            ))}
          </HomePanel>
          <HomePanel
            title={gt`Recent automation runs`}
            count={runs.length}
            empty={gt`No scheduled task has run yet.`}
          >
            {runs.map((item) => (
              <AutomationRow
                key={`${item.environmentId}:${item.taskId}`}
                item={item}
                environment={environmentLabel(item.environmentId)}
                nowMs={nowMs}
                onOpenThread={
                  item.threadId === null
                    ? null
                    : () => openThread(item.environmentId, item.threadId as ThreadId)
                }
                onOpenTask={() =>
                  void navigate({
                    to: "/settings/scheduled-tasks",
                    search: { environmentId: item.environmentId, taskId: item.taskId },
                  })
                }
              />
            ))}
          </HomePanel>
        </div>
      </div>
    </SidebarInset>
  );
}

function HomePanel(props: {
  readonly title: string;
  readonly count: number;
  readonly empty: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <section className={`rounded-lg border bg-card ${props.className ?? ""}`}>
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <h2 className="text-sm font-medium">{props.title}</h2>
        <span className="text-xs text-muted-foreground">{props.count}</span>
      </header>
      {props.count === 0 ? (
        <p className="px-3 py-4 text-sm text-muted-foreground">{props.empty}</p>
      ) : (
        <ul className="divide-y">{props.children}</ul>
      )}
    </section>
  );
}

const rowButton =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function WaitingRow(props: {
  readonly item: WaitingItem;
  readonly project: string | null;
  readonly environment: string | null;
  readonly nowMs: number;
  readonly onOpen: () => void;
}) {
  const { item } = props;
  return (
    <li>
      <button type="button" className={rowButton} onClick={props.onOpen}>
        <Badge variant={WAITING_VARIANT[item.reason]} size="sm">
          {WAITING_LABEL[item.reason]}
        </Badge>
        <span className="min-w-0 flex-1 truncate">{item.title}</span>
        <span className="shrink-0 truncate text-xs text-muted-foreground">
          {[props.project, props.environment].filter(Boolean).join(" · ")}
        </span>
        <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">
          {formatAgo(item.since, props.nowMs)}
        </span>
      </button>
    </li>
  );
}

function PullRequestRow(props: {
  readonly item: OpenPullRequestItem;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onOpenPullRequest: () => void;
}) {
  const gt = useGT();
  const { item } = props;
  const firstThread = item.threads[0];
  return (
    <li className="flex items-center gap-2 px-3 py-2 text-sm">
      <Badge variant={PR_VARIANT[item.attention]} size="sm">
        {PR_LABEL[item.attention]}
      </Badge>
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer truncate text-left hover:underline"
        onClick={props.onOpenPullRequest}
      >
        {item.isDraft ? `${gt`Draft`} · ` : ""}
        {item.title}
      </button>
      <span className="shrink-0 text-xs text-muted-foreground">
        {item.repository.split("/").pop()}#{item.number}
      </span>
      {firstThread ? (
        <button
          type="button"
          className="shrink-0 cursor-pointer text-xs text-muted-foreground hover:text-foreground"
          onClick={() => props.onOpenThread(firstThread.environmentId, firstThread.threadId)}
        >
          <T>Thread</T>
          {item.threads.length > 1 ? ` +${item.threads.length - 1}` : ""}
        </button>
      ) : null}
    </li>
  );
}

const RUN_LABEL: Record<AutomationRunItem["status"], string> = {
  never: "Blocked",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
};

function AutomationRow(props: {
  readonly item: AutomationRunItem;
  readonly environment: string | null;
  readonly nowMs: number;
  readonly onOpenThread: (() => void) | null;
  readonly onOpenTask: () => void;
}) {
  const gt = useGT();
  const { item } = props;
  const variant =
    item.status === "failed" || item.status === "never"
      ? "error"
      : item.status === "running"
        ? "info"
        : "success";
  return (
    <li className="flex items-center gap-2 px-3 py-2 text-sm">
      <Badge variant={variant} size="sm">
        {RUN_LABEL[item.status]}
      </Badge>
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer truncate text-left hover:underline"
        onClick={props.onOpenThread ?? props.onOpenTask}
      >
        {item.title}
        {item.enabled ? "" : ` (${gt`paused`})`}
      </button>
      {item.error ? (
        <span className="max-w-48 shrink truncate text-xs text-destructive">{item.error}</span>
      ) : null}
      {props.environment ? (
        <span className="shrink-0 text-xs text-muted-foreground">{props.environment}</span>
      ) : null}
      <button
        type="button"
        className="w-16 shrink-0 cursor-pointer text-right text-xs text-muted-foreground hover:text-foreground"
        onClick={props.onOpenTask}
      >
        {formatAgo(item.lastRunAt, props.nowMs)}
      </button>
    </li>
  );
}
