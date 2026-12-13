/* oxlint-disable t3code/no-untranslated-copy -- English-only fork */
import * as Schema from "effect/Schema";
import { ArrowLeftIcon, ExternalLinkIcon, ChevronRightIcon, ListFilterIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { readLocalApi } from "~/localApi";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { connectProject, ProjectReadError, type ProjectResults } from "./githubProject";

const isProjectError = Schema.is(ProjectReadError);

function GitHubLink({ url, label }: { url: string; label: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <a
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        const api = readLocalApi();
        if (!api) return;
        event.preventDefault();
        void api.shell.openExternal(url).then(
          () => setFailed(false),
          () => setFailed(true),
        );
      }}
    >
      {failed ? "Couldn’t open link. Copy its address to open it manually." : label}{" "}
      <ExternalLinkIcon aria-hidden className="size-3" />
    </a>
  );
}

export function GitHubProjectButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Button variant="outline" onClick={onOpen}>
      GitHub Project
    </Button>
  );
}

export function GitHubProjectViews({ onExit }: { onExit: () => void }) {
  const url = useRef<HTMLInputElement>(null);
  const [projectUrl, setProjectUrl] = useState("");
  const password = useRef<HTMLInputElement>(null);
  const reader = useRef<ReturnType<typeof connectProject> | null>(null);
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<{ selected: number | undefined } | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ProjectResults | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Discard the private connection when leaving Issues.
  useEffect(
    () => () => {
      request.current?.abort();
      reader.current = null;
    },
    [],
  );

  const load = async (selected?: number) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setRetry(null);
    setError("");
    setResult(null);
    try {
      if (!reader.current) {
        const token = password.current?.value ?? "";
        const entered = url.current?.value.trim() ?? "";
        reader.current = connectProject(entered, token);
        if (password.current) password.current.value = "";
        setProjectUrl(entered);
      }
      const next = await reader.current(controller.signal, selected);
      if (!controller.signal.aborted) setResult(next);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (isProjectError(cause) && cause.disconnect) reader.current = null;
      if (reader.current) setRetry({ selected });
      setError(
        isProjectError(cause)
          ? cause.message
          : "Can’t reach GitHub. Check your connection and try again.",
      );
    }
    if (!controller.signal.aborted) setBusy(false);
  };

  const view = result?.view;
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-label="GitHub project views">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={onExit}>
          <ArrowLeftIcon aria-hidden /> Issue list
        </Button>
        <h2 className="min-w-0 truncate text-sm font-semibold">
          {result?.title ?? "GitHub Project"}
        </h2>
        {(result || retry) && (
          <>
            {result && (
              <span className="text-xs text-muted-foreground">@{result.owner} · Read only</span>
            )}
            <Button
              variant="ghost-muted"
              className="sm:ml-auto"
              size="sm"
              onClick={() => {
                reader.current = null;
                setRetry(null);
                setError("");
                setProjectUrl("");
                setResult(null);
              }}
            >
              Disconnect
            </Button>
          </>
        )}
      </div>
      {busy ? (
        <p role="status" className="text-sm text-muted-foreground">
          Reading GitHub project…
        </p>
      ) : retry ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p role="alert">{error}</p>
          <Button variant="outline" onClick={() => void load(retry.selected)}>
            Retry
          </Button>
        </div>
      ) : !result ? (
        <div className="flex max-w-lg flex-col gap-3 rounded-xl border p-5 text-sm">
          <h3 className="font-medium">Explore saved views across repositories</h3>
          <p className="text-xs leading-relaxed text-muted-foreground">
            For your own GitHub.com project, use a short-lived classic personal access token with{" "}
            <code>read:project</code>. Fine-grained tokens don’t support user-owned projects.
          </p>
          <p className="text-xs leading-relaxed">
            Private issues also require <code>repo</code>, which grants broad read and write access
            to repositories. This view only reads data. It sends the token directly to GitHub and
            forgets it when you disconnect or leave Project views.
          </p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {!window.isSecureContext ? (
            <p role="alert">Use the desktop app or a secure connection to connect GitHub.</p>
          ) : (
            <>
              <label className="flex flex-col gap-1.5 text-xs font-medium">
                Project URL
                <Input
                  ref={url}
                  nativeInput
                  type="url"
                  defaultValue={projectUrl}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://github.com/users/owner/projects/1"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium">
                GitHub token
                <Input
                  ref={password}
                  nativeInput
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void load();
                    }
                  }}
                />
              </label>
              <Button className="self-start" onClick={() => void load()}>
                Connect project
              </Button>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {result.views.length > 0 && (
              <Select
                value={view?.number ?? null}
                onValueChange={(number) => {
                  if (number !== null) void load(number);
                }}
                items={result.views.map((v) => ({ value: v.number, label: v.name }))}
              >
                <SelectTrigger aria-label="Project view" className="w-fit max-w-full">
                  <ListFilterIcon aria-hidden />
                  <SelectValue placeholder="Choose a view" />
                </SelectTrigger>
                <SelectPopup>
                  {result.views.map((v) => (
                    <SelectItem key={v.number} value={v.number}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            )}
            <Button
              size="icon"
              variant="outline"
              aria-label="Refresh project"
              onClick={() => void load(view?.number)}
            >
              <RefreshIcon size="md" />
            </Button>
            <GitHubLink
              url={view ? `${result.base}/views/${view.number}` : result.base}
              label={view ? "Open view on GitHub" : "Open project on GitHub"}
            />
          </div>
          {result.moreViews && <p className="text-xs">Only the first 100 views are listed.</p>}
          {!view ? (
            <p role="status">
              View unavailable. Choose another view or check the project on GitHub.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <strong className="text-foreground">
                  {result.issues.length} {result.issues.length === 1 ? "issue" : "issues"}
                </strong>
                {result.byRepo && <span>Grouped by repository</span>}
                {result.byTarget && (
                  <span>
                    Target date {view.sortByFields?.nodes[0]?.direction === "DESC" ? "↓" : "↑"}
                  </span>
                )}
                {view.layout === "ROADMAP_LAYOUT" && (
                  <span>Start → Target · Open GitHub for the timeline</span>
                )}
                {view.filter && <code className="break-all">{view.filter}</code>}
              </div>
              {result.otherOrdering && (
                <p className="text-xs">Open GitHub for the full grouping and sort order.</p>
              )}
              {result.truncated && (
                <p role="status">Partial view. Only the first 1,000 project items were read.</p>
              )}
              {result.hidden > 0 && (
                <p role="status">Some items are inaccessible. Check repository permissions.</p>
              )}
              {!result.issues.length && !result.hidden && !result.truncated && (
                <p role="status" className="py-8 text-center text-sm text-muted-foreground">
                  No issues match this view.
                </p>
              )}
              <div className="flex flex-col">
                {result.issues.map((issue, index) => (
                  <Fragment key={issue.url}>
                    {result.byRepo && result.issues[index - 1]?.repo !== issue.repo && (
                      <h3 className="mb-1 mt-4 break-all px-2 text-xs font-semibold text-secondary-label first:mt-0">
                        {issue.repo}
                      </h3>
                    )}
                    <details className="group rounded-lg open:bg-muted/40">
                      <summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg p-2 hover:bg-accent/60 [&::-webkit-details-marker]:hidden">
                        <ChevronRightIcon
                          aria-hidden
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground group-open:rotate-90"
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="wrap-anywhere text-sm font-medium">{issue.title}</span>
                          <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                            <span className="break-all">
                              {!result.byRepo && issue.repo}#{issue.number}
                            </span>
                            {issue.status && <span>{issue.status}</span>}
                            {(issue.start ||
                              issue.target ||
                              view.layout === "ROADMAP_LAYOUT" ||
                              result.byTarget) && (
                              <span className="tabular-nums">
                                {issue.start && `Start ${issue.start} · `}Target{" "}
                                {issue.target ?? "unset"}
                              </span>
                            )}
                          </span>
                        </span>
                      </summary>
                      <div className="flex flex-col items-start gap-2 px-8 pb-4">
                        <GitHubLink url={issue.url} label="Open issue on GitHub" />
                        <p className="max-w-full whitespace-pre-wrap text-sm wrap-anywhere">
                          {issue.body || "No description."}
                        </p>
                      </div>
                    </details>
                  </Fragment>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
