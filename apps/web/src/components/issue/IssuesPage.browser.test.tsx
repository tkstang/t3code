import { page } from "vite-plus/test/browser";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  type IssueListInput,
  type IssueListResult,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";

const selectedIssue = {
  who: "all",
  status: "open",
  selectedEnvironmentId: "env-1",
  selectedProjectId: "project-1",
  tracker: "github",
  scope: "owner/repo",
  key: "7",
} as const;
const state = vi.hoisted(() => ({
  navigate: vi.fn(),
  loadPage:
    vi.fn<
      (request: { input: IssueListInput }) => Promise<AsyncResult.AsyncResult<IssueListResult>>
    >(),
  registry: null as unknown as AtomRegistry.AtomRegistry,
  detailReads: [] as Array<string>,
  search: null as Record<string, string> | null,
}));
const environmentId = EnvironmentId.make("env-1");
const answers = Atom.make<ReadonlyArray<readonly [EnvironmentId, IssueListResult]>>([]);

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: (() => state.navigate) as never,
  useSearch: (() => state.search ?? selectedIssue) as never,
}));
vi.mock(import("~/state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await original()),
    primaryServerKeybindingsAtom: Atom.make(DEFAULT_RESOLVED_KEYBINDINGS) as never,
  };
});
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [
      {
        environmentId: "env-1",
        label: "Local",
        serverConfig: { environment: { capabilities: { issues: true } } },
      },
    ],
  })) as never,
  useIssuesSupported: () => true,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
}));
vi.mock(import("~/state/issues"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    issueEnvironment: {
      ...actual.issueEnvironment,
      detail: ((target: Parameters<typeof actual.issueEnvironment.detail>[0]) => {
        state.detailReads.push(JSON.stringify(target));
        return actual.issueEnvironment.detail(target);
      }) as never,
    },
    useIssueList: () => ({
      answers: useAtomValue(answers),
      readAnswers: () => state.registry.get(answers),
      isPending: false,
      error: null,
      refresh: () => {},
      reload: () => {},
      retry: () => {},
    }),
    useIssueFilterCandidates: () => ({
      labels: [
        { name: "bug", color: "d73a4a", description: null },
        { name: "docs", color: "0075ca", description: null },
      ],
      assignees: [
        { id: "1", login: "alice", name: null, avatarUrl: null },
        { id: "2", login: "julius", name: null, avatarUrl: null },
      ],
      error: null,
      isPending: false,
      truncated: false,
      assigneeSearch: [],
    }),
  };
});
vi.mock(import("~/state/use-atom-command"), async (original) => {
  const { useAtomCommand } = await original();
  const { issueEnvironment } = await import("~/state/issues");
  return {
    useAtomCommand: (command, options) =>
      Object.is(command, issueEnvironment.listPage)
        ? (state.loadPage as never)
        : useAtomCommand(command, options),
  };
});

import {
  ISSUES_PANEL_REF,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { IssuesPage } from "./IssuesPage";

function setup() {
  state.navigate.mockReset();
  state.loadPage.mockReset();
  state.detailReads = [];
  state.search = null;
  const registry = AtomRegistry.make();
  state.registry = registry;
  useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });
  return { registry, [Symbol.dispose]: () => registry.dispose() };
}

const panelSurfaces = () =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ISSUES_PANEL_REF).surfaces;

const cursorKey = "github.com owner/repo";

function issuePage(key: string, title: string, next: string): IssueListResult {
  const tracker = IssueTrackerKind.make("github");
  return {
    viewers: {},
    trackers: [
      {
        tracker,
        host: "github.com",
        projectCount: 1,
        configured: true,
        capabilities: null,
        detail: null,
      },
    ],
    errors: [],
    entries: [
      {
        tracker,
        host: "github.com",
        scope: "owner/repo",
        key,
        displayKey: `#${key}`,
        title,
        url: `https://github.com/owner/repo/issues/${key}`,
        projectId: ProjectId.make("project-1"),
        projectTitle: "repo",
        state: { category: "open", name: "Open" },
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-01T00:00:00.000Z",
        closedAt: null,
        author: null,
        assignees: [],
        labels: [],
        commentCount: 0,
      },
    ],
    nextCursors: { [cursorKey]: next },
  };
}

describe("IssuesPage selection", () => {
  it("hides the issue panel when Back clears the selection and reopens it on Forward", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Selected issue", "next")]]);
    const listOnly = { who: "all", status: "open" };
    state.search = listOnly;
    const ui = () => (
      <RegistryContext value={setupState.registry}>
        <IssuesPage />
      </RegistryContext>
    );
    await using screen = await render(ui());
    const row = screen.getByRole("button", { name: /Selected issue/ });
    const panelOpen = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ISSUES_PANEL_REF)
        .isOpen;

    await act(() => (row.element() as HTMLButtonElement).click());
    state.search = selectedIssue;
    await screen.rerender(ui());
    await expect.element(row).toHaveAttribute("aria-current", "true");
    const tabs = panelSurfaces();

    state.search = listOnly;
    await screen.rerender(ui());
    await expect.element(row).not.toHaveAttribute("aria-current");
    expect(panelOpen()).toBe(false);
    expect(panelSurfaces()).toEqual(tabs);

    state.search = selectedIssue;
    await screen.rerender(ui());
    await expect.element(row).toHaveAttribute("aria-current", "true");
    expect(panelOpen()).toBe(true);
  });

  it("copies the open issue link on Cmd/Ctrl+Shift+C with feedback", async () => {
    using setupState = setup();
    setupState.registry.set(answers, [[environmentId, issuePage("7", "Selected issue", "next")]]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    using _clipboard = vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const ui = () => (
      <RegistryContext value={setupState.registry}>
        <IssuesPage />
      </RegistryContext>
    );
    await using screen = await render(ui());
    const row = screen.getByRole("button", { name: /Selected issue/ });
    await act(() => (row.element() as HTMLButtonElement).click());

    await act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "C",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect(writeText).toHaveBeenCalledWith("https://github.com/owner/repo/issues/7");
  });
});

it("keeps project reads separate from tracker state and forgets access on exit", async () => {
  using setupState = setup();
  state.search = { who: "all", status: "open" };
  setupState.registry.set(answers, [[environmentId, issuePage("7", "Original issue", "next")]]);
  await using screen = await render(
    <RegistryContext value={setupState.registry}>
      <IssuesPage />
    </RegistryContext>,
  );
  const url = "https://github.com/users/example/projects/8";
  const view = {
    number: 3,
    name: "Work",
    filter: "is:open",
    layout: "TABLE_LAYOUT",
    groupByFields: { nodes: [{ dataType: "REPOSITORY" }] },
    sortByFields: { nodes: [] },
  };
  const views = {
    nodes: [view, { ...view, number: 6, name: "Waiting", filter: "label:waiting" }],
    pageInfo: { hasNextPage: false },
  };
  const project = (data: object) =>
    Response.json({
      data: {
        viewer: { login: "example", projectV2: { id: "project", title: "Example board", ...data } },
      },
    });
  using api = vi
    .spyOn(window, "fetch")
    .mockRejectedValue(new Error("Unexpected fetch"))
    .mockResolvedValueOnce(project({ views }))
    .mockResolvedValueOnce(
      project({
        items: {
          nodes: [
            {
              type: "ISSUE",
              content: {
                number: 7,
                title: "Project issue",
                bodyText: "Review the new import process.",
                repository: { nameWithOwner: "example/library" },
              },
            },
          ],
          pageInfo: { hasNextPage: false },
        },
      }),
    )
    .mockResolvedValueOnce(project({ views }))
    .mockResolvedValueOnce(new Response(null, { status: 403, headers: { "retry-after": "60" } }))
    .mockResolvedValueOnce(project({ views }))
    .mockResolvedValueOnce(project({ items: { nodes: [], pageInfo: { hasNextPage: false } } }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const open = screen.getByRole("button", { name: "GitHub Project" });
  await open.click();
  await screen.getByLabelText("GitHub token").fill("example-credential");
  await screen.getByLabelText("Project URL").fill("https://github.com/example");
  await screen.getByRole("button", { name: "Connect project" }).click();
  await expect.element(screen.getByText(/Enter a personal GitHub project/)).toBeVisible();
  await expect.element(screen.getByLabelText("GitHub token")).toHaveValue("example-credential");
  await screen.getByLabelText("Project URL").fill(url);
  await screen.getByRole("button", { name: "Connect project" }).click();
  await expect.element(screen.getByRole("heading", { name: "example/library" })).toBeVisible();
  await screen.getByText("Project issue").click();
  await expect.element(screen.getByText("Review the new import process.")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open issue on GitHub" }))
    .toHaveAttribute("href", "https://github.com/example/library/issues/7");
  await screen.getByRole("combobox", { name: "Project view" }).click();
  await page.getByRole("option", { name: "Waiting" }).click();
  await expect.element(screen.getByText(/rate limit reached/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await screen.getByRole("button", { name: "Retry" }).click();
  await expect.element(screen.getByText("No issues match this view.")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open view on GitHub" }))
    .toHaveAttribute("href", url + "/views/6");
  expect(JSON.parse(String(api.mock.calls[5]?.[1]?.body)).variables.filter).toBe("label:waiting");
  await screen.getByRole("button", { name: "Issue list" }).click();
  await expect.element(screen.getByText("Original issue")).toBeVisible();
  await open.click();
  await expect.element(screen.getByLabelText("GitHub token")).toHaveValue("");
  await screen.getByLabelText("Project URL").fill(url);
  await screen.getByLabelText("GitHub token").fill("example-credential");
  await screen.getByRole("button", { name: "Connect project" }).click();
  await expect.element(screen.getByText(/Check the owner/)).toBeVisible();
  await expect.element(screen.getByLabelText("GitHub token")).toHaveValue("");
  expect(JSON.stringify([localStorage, sessionStorage])).not.toContain("example-credential");
  expect(state.navigate).not.toHaveBeenCalled();
  expect(state.detailReads).toHaveLength(0);
});
