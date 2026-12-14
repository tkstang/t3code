import { useAtomValue } from "@effect/atom-react";
import { connectionStatusTitle } from "@t3tools/client-runtime/connection";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { type MouseEvent, type ReactNode, useEffect, useState } from "react";

import { useOpenLink } from "../../browser/useOpenLink";
import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { pullRequestLinkPanelTarget } from "../../lib/openPullRequestLink";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useProjects, useQuietThreadShells, useVisibleThreadShells } from "../../state/entities";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { useSidebarFilteredThreadKeys } from "../sidebar/spaces/useSidebarInboxThreads";
import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  type AutomationRunBadge,
  type AutomationRunItem,
  countUnsyncedPullRequests,
  deriveOpenPullRequests,
  deriveRecentAutomationRuns,
  deriveWaitingForYou,
  type FeedCoverage,
  formatAgo,
  type OpenPullRequestItem,
  openPullRequestsSummary,
  type PullRequestAttention,
  shellFeedState,
  summarizeFeedCoverage,
  taskFeedState,
  listedBySidebarFilters,
  type WaitingItem,
  type WaitingReason,
} from "./homePage.logic";
import { HomeBriefing } from "./HomeBriefing";
import { HOME_SHORTCUT_LABEL, readOpenHomeOnStart, writeOpenHomeOnStart } from "./homePreferences";

const scheduledTasksByEnvironmentAtom = environmentAtomList(
  "home-scheduled-tasks",
  (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);
const shellStatusByEnvironmentAtom = environmentAtomList(
  "home-shell-status",
  environmentShell.statusAtom,
);
const shellHasSnapshotByEnvironmentAtom = environmentAtomList(
  "home-shell-has-snapshot",
  environmentShell.hasSnapshotAtom,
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

// Same strings (and contexts) as the sidebar row status, so they reuse its translations.
const WAITING_LABEL: Record<WaitingReason, string | Msg> = {
  approval: msg({ context: "thread status: needs approval" })`Approval`,
  input: msg({ context: "thread status: needs user input" })`Input`,
  request: msg({ context: "thread status: guest request" })`Request`,
  failed: msg({ context: "thread status" })`Failed`,
  limited: msg({ context: "thread status: usage limited" })`Limited`,
  finished: msg({ context: "thread status" })`Done`,
};

const WAITING_VARIANT: Record<WaitingReason, "warning" | "error" | "info" | "secondary"> = {
  approval: "warning",
  input: "warning",
  request: "warning",
  failed: "error",
  limited: "error",
  finished: "info",
};

// Reuses the pull request page's strings where one says the same thing.
const PR_LABEL: Record<PullRequestAttention, string | Msg> = {
  failing: msg("Checks failing"),
  "changes-requested": msg("Changes requested"),
  conflicting: msg("Has conflicts"),
  rebase: msg("Needs rebase"),
  pending: msg("Checks running"),
  "review-required": msg("Review required"),
  ready: msg("Checks passing"),
  approved: msg({ context: "review decision" })`Approved`,
  unknown: msg("Not synced"),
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

/** Dispatch status, never the agent's outcome: "Dispatched" means the run started. */
const RUN_LABEL: Record<AutomationRunBadge, string | Msg> = {
  blocked: msg("Blocked by policy"),
  failed: msg("Dispatch failed"),
  running: msg({ context: "scheduled task run status" })`Running`,
  dispatched: msg("Dispatched"),
};

const RUN_VARIANT: Record<AutomationRunBadge, "error" | "warning" | "info" | "secondary"> = {
  blocked: "warning",
  failed: "error",
  running: "info",
  dispatched: "secondary",
};

interface CoverageNotes {
  readonly loading: (environments: string) => string | Msg;
  readonly stale: (environments: string) => string | Msg;
  readonly unavailable: (environments: string) => string | Msg;
}

const THREAD_COVERAGE_NOTES: CoverageNotes = {
  loading: (environments) => msg`Loading threads on ${{ environments }}`,
  stale: (environments) => msg`Not live, showing saved threads: ${{ environments }}`,
  unavailable: (environments) => msg`Could not load threads: ${{ environments }}`,
};

// The Scheduled tasks settings page's own summaries.
const TASK_COVERAGE_NOTES: CoverageNotes = {
  loading: (environments) => msg`Loading scheduled tasks on ${{ environments }}`,
  stale: (environments) => msg`Not connected: ${{ environments }}`,
  unavailable: (environments) => msg`Could not load scheduled tasks: ${{ environments }}`,
};

export function HomePage() {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const openPullRequest = useOpenHomePullRequest();
  const now = useMinuteClock();
  const nowMs = Date.parse(now);
  // Home lists what the sidebar's Filters list, across every Space (Thomas, 2026-12-14).
  // The keys come from quiet shells, as in the sidebar; the panels read live ones.
  const quietShells = useQuietThreadShells();
  const sidebarFilteredKeys = useSidebarFilteredThreadKeys(quietShells);
  const threads = listedBySidebarFilters(useVisibleThreadShells(), sidebarFilteredKeys);
  const projects = useProjects();
  const { environments } = useEnvironments();
  const [openOnStart, setOpenOnStart] = useState(readOpenHomeOnStart);

  const enabled = environments.filter((environment) => environment.entry.enabled);
  const enabledIds = enabled.map((environment) => environment.environmentId);
  const shellStatuses = useAtomValue(shellStatusByEnvironmentAtom(environmentIdsKey(enabledIds)));
  const shellSnapshots = useAtomValue(
    shellHasSnapshotByEnvironmentAtom(environmentIdsKey(enabledIds)),
  );
  const connectedIds = enabled.flatMap((environment) =>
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

  // Missing data never reads as all clear: each panel knows which environments it has heard from.
  const threadCoverage = summarizeFeedCoverage(
    enabled.map((environment, index) => ({
      label: environment.label,
      state: shellFeedState({
        phase: environment.connection.phase,
        shellStatus: shellStatuses[index] ?? "empty",
        hasSnapshot: shellSnapshots[index] ?? false,
      }),
    })),
  );
  const taskCoverage = summarizeFeedCoverage(
    enabled.map((environment) => {
      const index = connectedIds.indexOf(environment.environmentId);
      const query = index < 0 ? undefined : taskQueries[index];
      const state = taskFeedState({
        phase: environment.connection.phase,
        result:
          query === undefined
            ? index < 0
              ? null
              : "initial"
            : query._tag === "Success"
              ? "success"
              : query._tag === "Failure"
                ? "failure"
                : "initial",
      });
      const reason =
        query?._tag === "Failure"
          ? formatEnvironmentQueryError(query.cause, messages)
          : index < 0 && state === "unavailable"
            ? connectionStatusTitle(environment.connection, messages)
            : null;
      return { label: reason ? `${environment.label} (${reason})` : environment.label, state };
    }),
  );

  const waiting = deriveWaitingForYou(threads, { now });
  const pullRequests = deriveOpenPullRequests(threads);
  const unsyncedPullRequests = countUnsyncedPullRequests(threads);
  const pullRequestSummary = openPullRequestsSummary({
    openCount: pullRequests.length,
    unsyncedCount: unsyncedPullRequests,
  });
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
          {gt({ context: "the home screen" })`Home`}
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
          <HomeBriefing
            feeds={tasksByEnvironment}
            coverage={taskCoverage}
            environmentLabel={environmentLabel}
            openThread={openThread}
          />
          <HomePanel
            title={gt`Waiting for you`}
            count={waiting.length}
            coverage={threadCoverage}
            notes={THREAD_COVERAGE_NOTES}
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
            coverage={threadCoverage}
            notes={THREAD_COVERAGE_NOTES}
            empty={
              pullRequestSummary.empty === "unconfirmed"
                ? gt`No confirmed open pull requests. Linked pull requests not synced yet, state unknown: ${unsyncedPullRequests}`
                : gt`No open pull requests are linked to a thread.`
            }
            footer={
              pullRequestSummary.footer
                ? gt`Linked pull requests not synced yet, state unknown: ${unsyncedPullRequests}`
                : null
            }
          >
            {pullRequests.map((item) => (
              <PullRequestRow
                key={item.key}
                item={item}
                onOpenThread={openThread}
                onOpenPullRequest={(event) => openPullRequest(event, item)}
              />
            ))}
          </HomePanel>
          <HomePanel
            title={gt`Latest run of each scheduled task`}
            subtitle={gt`Dispatch status: whether each task's latest run started, not how the agent did.`}
            count={runs.length}
            coverage={taskCoverage}
            notes={TASK_COVERAGE_NOTES}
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
  readonly subtitle?: string;
  readonly count: number;
  readonly coverage: FeedCoverage;
  readonly notes: CoverageNotes;
  readonly empty: string;
  readonly footer?: string | null;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { coverage } = props;
  // Only a panel that heard from every environment may say there is nothing.
  const emptyText =
    coverage.kind === "complete"
      ? props.empty
      : coverage.kind === "loading"
        ? gt`Loading`
        : coverage.kind === "unavailable"
          ? gt`Not available: no environment has sent this yet.`
          : gt`Nothing here from the environments that answered.`;
  const notes =
    coverage.kind === "partial"
      ? (["loading", "stale", "unavailable"] as const).flatMap((kind) =>
          coverage[kind].length > 0
            ? [{ kind, text: props.notes[kind](coverage[kind].join(", ")) }]
            : [],
        )
      : [];
  return (
    <section
      className={`rounded-lg border bg-card ${props.className ?? ""}`}
      aria-busy={coverage.kind === "loading"}
    >
      <header className="border-b px-3 py-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-medium">{props.title}</h2>
          <span className="text-xs text-muted-foreground">
            {coverage.kind === "complete" || props.count > 0 ? props.count : "–"}
          </span>
        </div>
        {props.subtitle ? <p className="text-xs text-muted-foreground">{props.subtitle}</p> : null}
      </header>
      {notes.length > 0 ? (
        <div role="status" className="border-b px-3 py-1.5 text-xs text-warning-foreground">
          {notes.map((note) => (
            <p key={note.kind}>{messages(note.text)}</p>
          ))}
        </div>
      ) : null}
      {props.count === 0 ? (
        <p className="px-3 py-4 text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="divide-y">{props.children}</ul>
      )}
      {props.footer ? (
        <p className="border-t px-3 py-1.5 text-xs text-muted-foreground">{props.footer}</p>
      ) : null}
    </section>
  );
}

/**
 * Opens a pull request the way a PR link in a thread does (`pullRequestLinkPanelTarget`, the
 * opener's own resolver), scoped to the linked thread's environment and project so the pull
 * requests page selects it. Modified clicks, or the in-app setting off, open it in the browser.
 */
function useOpenHomePullRequest() {
  const navigate = useNavigate();
  const messages = useMessages();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const openInApp = useClientSettings((settings) => settings.pullRequestLinksOpenInApp);
  const openLink = useOpenLink(undefined);
  return (event: MouseEvent<HTMLElement>, item: OpenPullRequestItem) => {
    if (event.button > 1) return;
    event.preventDefault();
    const external =
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1;
    if (openInApp && !external) {
      const thread = item.threads[0];
      const resolve = (scoped: boolean) =>
        pullRequestLinkPanelTarget({
          url: item.url,
          environmentId: scoped ? thread?.environmentId : undefined,
          projectId: scoped ? thread?.projectId : undefined,
          primaryEnvironmentId,
          lendHostProject: false,
        });
      // The linked thread's project first; then any environment with a matching project.
      const target = (thread ? resolve(true) : null) ?? resolve(false);
      if (target !== null) {
        void navigate({
          to: "/pull-requests",
          search: {
            involvement: "all",
            state: "all",
            repository: target.repository,
            number: target.number,
            ...(target.host === undefined ? {} : { selectedHost: target.host }),
            selectedProjectId: target.project.id,
            selectedEnvironmentId: target.project.environmentId,
          },
        });
        return;
      }
    }
    void openLink(item.url, { event }).catch((error: unknown) => {
      console.error(error);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: messages(msg("Unable to open pull request link")),
        }),
      );
    });
  };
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
  const messages = useMessages();
  const { item } = props;
  return (
    <li>
      <button type="button" className={rowButton} onClick={props.onOpen}>
        <Badge variant={WAITING_VARIANT[item.reason]} size="sm">
          {messages(WAITING_LABEL[item.reason])}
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
  readonly onOpenPullRequest: (event: MouseEvent<HTMLElement>) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { item } = props;
  const firstThread = item.threads[0];
  return (
    <li className="flex items-center gap-2 px-3 py-2 text-sm">
      <Badge variant={PR_VARIANT[item.attention]} size="sm">
        {messages(PR_LABEL[item.attention])}
      </Badge>
      {/* A real link, so middle and modified clicks reach the opener (auxclick) like a PR link. */}
      <a
        href={item.url}
        target="_blank"
        rel="noreferrer"
        className="min-w-0 flex-1 cursor-pointer truncate text-left hover:underline"
        onClick={props.onOpenPullRequest}
        onAuxClick={props.onOpenPullRequest}
      >
        {item.isDraft ? `${gt({ context: "pull request filter" })`Draft`} · ` : ""}
        {item.title}
      </a>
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

function AutomationRow(props: {
  readonly item: AutomationRunItem;
  readonly environment: string | null;
  readonly nowMs: number;
  readonly onOpenThread: (() => void) | null;
  readonly onOpenTask: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { item } = props;
  const detail = item.blockedReason ?? item.error;
  return (
    <li className="flex items-center gap-2 px-3 py-2 text-sm">
      <Badge variant={RUN_VARIANT[item.badge]} size="sm">
        {messages(RUN_LABEL[item.badge])}
      </Badge>
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer truncate text-left hover:underline"
        onClick={props.onOpenThread ?? props.onOpenTask}
      >
        {item.title}
        {item.enabled ? "" : ` (${gt`Paused`})`}
      </button>
      {detail ? (
        <SharedTooltipTrigger
          render={
            <span
              className={`max-w-48 shrink truncate text-xs ${item.blockedReason ? "text-warning-foreground" : "text-destructive"}`}
            />
          }
          label={detail}
        >
          {detail}
        </SharedTooltipTrigger>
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
