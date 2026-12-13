import * as Schema from "effect/Schema";

type Connection<T> = { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
type View = {
  number: number;
  name: string;
  filter: string | null;
  layout: string;
  groupByFields: { nodes: { dataType: string }[] };
  sortByFields: { nodes: { direction: string; field: { name: string } }[] };
};
type DateField = { date?: string; issueFieldValue?: { value?: string } | null } | null;
type Item = {
  type: string;
  content: {
    number: number;
    title: string;
    bodyText: string;
    repository: { nameWithOwner: string };
  } | null;
  start: DateField;
  target: DateField;
  status: { name?: string } | null;
};
type ProjectPage = { id: string; items: Connection<Item> };
type Project = { id: string; title: string; views: Connection<View> };
type Viewer<T> = { viewer: { login: string; projectV2: T | null } };

// GitHub evaluates its own saved filters, including native dependency and issue fields.
// Resolve through viewer (never an environment's tracker credential or a URL-supplied host).
const viewsQuery = `query ProjectViews($number: Int!) {
  viewer {
    login
    projectV2(number: $number) {
      id title
      views(first: 100) {
        pageInfo { hasNextPage }
        nodes {
          number name filter layout
          groupByFields(first: 2) { nodes { ... on ProjectV2FieldCommon { dataType } } }
          sortByFields(first: 2) { nodes { direction field { ... on ProjectV2FieldCommon { name } } } }
        }
      }
    }
  }
}`;
const itemsQuery = `query ProjectIssues($number: Int!, $filter: String, $after: String) {
  viewer {
    login
    projectV2(number: $number) {
      id
      items(first: 50, query: $filter, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          type
          content { ... on Issue { number title bodyText repository { nameWithOwner } } }
          status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          start: fieldValueByName(name: "Start date") { ...DateValue }
          target: fieldValueByName(name: "Target date") { ...DateValue }
        }
      }
    }
  }
}
fragment DateValue on ProjectV2ItemFieldValue {
  ... on ProjectV2ItemFieldDateValue { date }
  ... on ProjectV2ItemIssueFieldValue { issueFieldValue { ... on IssueFieldDateValue { value } } }
}`;

const denied =
  "GitHub couldn’t access this personal project. Check the owner, project number and token permissions.";
export class ProjectReadError extends Schema.TaggedError<ProjectReadError>()("ProjectReadError", {
  message: Schema.String,
}) {}

export function connectProject(url: string, token: string) {
  const match =
    /^https:\/\/github\.com\/users\/([a-z0-9-]+)\/projects\/([1-9]\d*)(?:\/views\/([1-9]\d*))?\/?$/i.exec(
      url.trim(),
    );
  if (!match || !token.trim() || Number(match[2]) > 2147483647) {
    throw new ProjectReadError({
      message: "Enter a personal GitHub project or view URL and a token.",
    });
  }
  const owner = match[1]!.toLowerCase();
  const number = Number(match[2]);
  const base = `https://github.com/users/${owner}/projects/${number}`;
  let projectId: string | undefined;

  async function read<T extends { id: string }>(
    query: string,
    variables: object,
    signal: AbortSignal,
  ): Promise<T> {
    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${token.trim()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { number, ...variables } }),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    });
    if (
      response.status === 429 ||
      (response.headers.get("x-ratelimit-remaining") === "0" && !response.ok)
    ) {
      throw new ProjectReadError({ message: "GitHub rate limit reached. Try again later." });
    }
    if ([401, 403, 404].includes(response.status)) throw new ProjectReadError({ message: denied });
    if (!response.ok)
      throw new ProjectReadError({ message: "GitHub is unavailable. Try again later." });
    const result = (await response.json()) as { data?: Viewer<T>; errors?: { type?: string }[] };
    if (result.errors?.some((error) => error.type === "RATE_LIMITED")) {
      throw new ProjectReadError({ message: "GitHub rate limit reached. Try again later." });
    }
    const viewer = result.data?.viewer;
    if (
      result.errors?.length ||
      !viewer?.projectV2 ||
      viewer.login.toLowerCase() !== owner ||
      (projectId && viewer.projectV2.id !== projectId)
    )
      throw new ProjectReadError({ message: denied });
    signal.throwIfAborted();
    projectId = viewer.projectV2.id;
    return viewer.projectV2;
  }

  return async (signal: AbortSignal, selected = match[3] ? Number(match[3]) : undefined) => {
    const project = await read<Project>(viewsQuery, {}, signal);
    const views = project.views.nodes;
    const view = selected === undefined ? views[0] : views.find((v) => v.number === selected);
    const info = {
      title: project.title,
      base,
      owner,
      views,
      moreViews: project.views.pageInfo.hasNextPage,
      view,
    };
    const rows = new Map<
      string,
      {
        repo: string;
        number: number;
        title: string;
        body: string;
        status: string | undefined;
        start: string | undefined;
        target: string | undefined;
        url: string;
      }
    >();
    let hidden = 0;
    let after: string | null = null;
    if (view) {
      for (let page = 0; page < 20; page++) {
        const pageResult: ProjectPage = await read<ProjectPage>(
          itemsQuery,
          { filter: view.filter, after },
          signal,
        );
        const items = pageResult.items;
        for (const item of items.nodes) {
          if (!item?.content || item.type === "REDACTED") {
            hidden++;
            continue;
          }
          if (item.type !== "ISSUE") continue;
          const { number: issue, title, bodyText, repository } = item.content;
          const repo = repository.nameWithOwner;
          const url = `https://github.com/${repo}/issues/${issue}`;
          rows.set(url, {
            repo,
            number: issue,
            title,
            body: bodyText,
            url,
            status: item.status?.name,
            start: item.start?.issueFieldValue?.value ?? item.start?.date,
            target: item.target?.issueFieldValue?.value ?? item.target?.date,
          });
        }
        if (!items.pageInfo.hasNextPage) {
          after = null;
          break;
        }
        after = items.pageInfo.endCursor;
        if (!after)
          throw new ProjectReadError({
            message: "GitHub returned an incomplete page. Try refreshing.",
          });
      }
    }
    const groups = view?.groupByFields.nodes ?? [];
    const sorts = view?.sortByFields.nodes ?? [];
    const byRepo = groups[0]?.dataType === "REPOSITORY";
    const sort = sorts[0];
    const byTarget = sort?.field.name === "Target date";
    const issues = [...rows.values()].sort((a, b) => {
      if (byRepo && a.repo !== b.repo) return a.repo.localeCompare(b.repo);
      if (!byTarget) return 0;
      if (!a.target || !b.target) return Number(!a.target) - Number(!b.target);
      return a.target.localeCompare(b.target) * (sort.direction === "DESC" ? -1 : 1);
    });
    return {
      ...info,
      issues,
      hidden,
      truncated: after !== null,
      byRepo,
      byTarget,
      otherOrdering: groups.length > Number(byRepo) || sorts.length > Number(byTarget),
    };
  };
}
export type ProjectResults = Awaited<ReturnType<ReturnType<typeof connectProject>>>;
