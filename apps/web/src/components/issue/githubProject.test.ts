import { expect, it, vi } from "vite-plus/test";
import { connectProject, ProjectReadError } from "./githubProject";

const url = "https://github.com/users/example/projects/9";
const signal = () => new AbortController().signal;
const answer = (project: object, login = "example") =>
  Response.json({
    data: { viewer: { login, projectV2: { id: "board", ...project } } },
  });
const metadata = (filter: string) =>
  answer({
    views: {
      nodes: [
        {
          number: 2,
          filter,
          groupByFields: { nodes: [] },
          sortByFields: { nodes: [{ field: { name: "Target date" }, direction: "ASC" }] },
        },
      ],
      pageInfo: { hasNextPage: false },
    },
  });

it("rejects a different owner, replaced project or partially denied read without displaying private rows", async () => {
  using api = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Unexpected fetch"))
    .mockResolvedValueOnce(answer({}, "another"))
    .mockResolvedValueOnce(metadata("is:open"))
    .mockResolvedValueOnce(answer({ id: "replacement" }))
    .mockResolvedValueOnce(
      Response.json({
        data: { viewer: { login: "example", projectV2: { id: "board" } } },
        errors: [{ type: "FORBIDDEN" }],
      }),
    );
  expect(() => connectProject(url.replace("github.com", "github.com.invalid"), "test")).toThrow(
    ProjectReadError,
  );
  const read = connectProject(url, "test");
  await expect(read(signal())).rejects.toThrow(ProjectReadError);
  await expect(read(signal())).rejects.toThrow(ProjectReadError);
  await expect(read(signal())).rejects.toThrow(ProjectReadError);
  for (const [endpoint, init] of api.mock.calls) {
    expect(endpoint).toBe("https://api.github.com/graphql");
    expect(init).toMatchObject({
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
  }
});

it("uses the live filter on every page, orders native issue dates across repos, and drops old results on refresh", async () => {
  const issue = (repo: string, date?: string) => ({
    type: "ISSUE",
    content: { number: 4, repository: { nameWithOwner: repo } },
    target: date ? { issueFieldValue: { value: date } } : null,
  });
  const page = (nodes: object[], endCursor?: string) =>
    answer({ items: { nodes, pageInfo: { endCursor, hasNextPage: !!endCursor } } });
  using api = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Unexpected fetch"))
    .mockResolvedValueOnce(metadata("is:open"))
    .mockResolvedValueOnce(page([issue("x/b", "2026-02-04"), issue("x/c")], "next"))
    .mockResolvedValueOnce(page([issue("x/a", "2026-01-18"), { type: "REDACTED", content: null }]))
    .mockResolvedValueOnce(metadata("label:review"))
    .mockResolvedValueOnce(page([]));
  const read = connectProject(url + "/views/2", "test");
  const result = await read(signal());
  expect(result.issues.map((i) => i.repo)).toEqual(["x/a", "x/b", "x/c"]);
  expect(result.hidden).toBe(1);
  expect((await read(signal())).issues).toEqual([]);
  const variables = (index: number) =>
    JSON.parse(String(api.mock.calls[index]?.[1]?.body)).variables;
  expect(variables(2)).toEqual({ number: 9, filter: "is:open", after: "next" });
  expect(variables(4)).toEqual({ number: 9, filter: "label:review", after: null });
});
