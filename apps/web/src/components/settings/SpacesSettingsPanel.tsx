/* oxlint-disable t3code/no-untranslated-copy -- English-only fork */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { cn } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironmentIdentities } from "~/state/environments";
import { compileHiddenRule, type HiddenRule } from "../sidebar/spaces/sidebarSpaces.logic";
import { useSidebarSpacesStore } from "../sidebar/spaces/sidebarSpacesStore";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

const inputStyle =
  "h-8 min-w-0 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring";

export function SpacesSettingsPanel() {
  const projectGroups = useSidebarProjectGroups();
  const projects = pickableProjectGroups(projectGroups);
  const threads = useQuietThreadShells();
  const groups = new Map<string, string>();
  for (const thread of threads) {
    if (thread.group && thread.archivedAt === null) groups.set(thread.group.id, thread.group.name);
  }
  return (
    <SettingsPageContainer>
      <SpacesEditor
        projects={new Map(projects.map((p) => [p.projectKey, p.displayName]))}
        groups={groups}
      />
      <AutomationsSpaceSection />
      <HiddenThreadsSection projectGroups={projectGroups} threads={threads} />
      <EnvironmentNicknamesSection />
    </SettingsPageContainer>
  );
}

/** Sidebar-only names: pickers, settings and tools keep each environment's real name. */
function EnvironmentNicknamesSection() {
  const environments = useEnvironmentIdentities();
  const nicknames = useSidebarSpacesStore((state) => state.environmentNicknames);
  const setNickname = useSidebarSpacesStore((state) => state.setEnvironmentNickname);
  return (
    <SettingsSection
      id="sidebar-environment-names"
      title="Sidebar environment names"
      description="Shorter names for the sidebar on this device. Pickers, settings and tools keep the real name. Leave a name blank to use the real one."
    >
      <div className="flex flex-col gap-1 p-2">
        {environments.length === 0 && (
          <p className="px-1 py-2 text-xs text-muted-foreground">No environments yet</p>
        )}
        {environments.map(({ environmentId, label }) => {
          const nickname = nicknames[environmentId] ?? "";
          return (
            <label key={environmentId} className="flex items-center gap-3 px-1 py-1 text-sm">
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <input
                // Remounts when the stored name changes elsewhere, such as another window.
                key={nickname}
                className={inputStyle + " w-48"}
                aria-label={`Sidebar name for ${label}`}
                placeholder={label}
                defaultValue={nickname}
                onBlur={(event) => {
                  const input = event.currentTarget;
                  input.value = input.value.trim();
                  setNickname(environmentId, input.value);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    e.currentTarget.value = nickname;
                  }
                  if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                }}
              />
            </label>
          );
        })}
      </div>
    </SettingsSection>
  );
}

function SpacesEditor({
  projects,
  groups,
}: {
  projects: ReadonlyMap<string, string>;
  groups: ReadonlyMap<string, string>;
}) {
  const store = useSidebarSpacesStore();
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const active = store.spaces.find((space) => space.id === selected) ?? store.spaces[0];
  return (
    <>
      <SettingsSection
        id="spaces"
        title="Spaces"
        description="Choose what appears in the sidebar on this device. Swipe and keyboard shortcuts follow this order. All stays first."
      >
        <div className="flex flex-col gap-1 p-2">
          {store.spaces.map((space, index) => (
            <div
              key={space.id}
              className={`flex items-center gap-1 rounded-md px-1 ${active === space ? "bg-accent" : "hover:bg-muted"}`}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-2 py-2 text-sm"
                aria-pressed={active === space}
                onClick={() => setSelected(space.id)}
              >
                <span className="truncate font-medium">{space.name}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                  {space.rest
                    ? "Everything else"
                    : `${space.projectKeys.length} ${space.projectKeys.length === 1 ? "project" : "projects"} · ${space.groupIds?.length ?? 0} ${space.groupIds?.length === 1 ? "group" : "groups"}`}
                </span>
              </button>
              <Button
                variant="ghost-muted"
                size="icon-sm"
                disabled={index === 0}
                aria-label={`Move ${space.name} up`}
                onClick={() => {
                  setSelected(space.id);
                  store.moveSpace(space.id, -1);
                }}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                variant="ghost-muted"
                size="icon-sm"
                disabled={index === store.spaces.length - 1}
                aria-label={`Move ${space.name} down`}
                onClick={() => {
                  setSelected(space.id);
                  store.moveSpace(space.id, 1);
                }}
              >
                <ArrowDownIcon />
              </Button>
            </div>
          ))}
          <form
            className="flex gap-2 p-1"
            onSubmit={(event) => {
              event.preventDefault();
              const id = store.addSpace(draft, []);
              if (id) {
                setSelected(id);
                setDraft("");
              }
            }}
          >
            <input
              className={inputStyle + " flex-1"}
              value={draft}
              onChange={(e) => setDraft(e.currentTarget.value)}
              aria-label="New Space name"
              placeholder="New Space name"
            />
            <Button type="submit" size="sm" disabled={!draft.trim()}>
              <PlusIcon />
              Add Space
            </Button>
          </form>
          {!store.spaces.some((space) => space.rest) && (
            <div className="flex flex-wrap items-center gap-2 px-1 py-2">
              <Button variant="outline" size="sm" onClick={() => setSelected(store.addUnspaced())}>
                <PlusIcon />
                Add Unspaced
              </Button>
              <span className="text-xs text-muted-foreground">
                Automatically lists threads outside all your other Spaces.
              </span>
            </div>
          )}
        </div>
      </SettingsSection>
      {active && <SpaceEditor key={active.id} id={active.id} projects={projects} groups={groups} />}
    </>
  );
}

function SpaceEditor({
  id,
  projects,
  groups,
}: {
  id: string;
  projects: ReadonlyMap<string, string>;
  groups: ReadonlyMap<string, string>;
}) {
  const store = useSidebarSpacesStore();
  const space = store.spaces.find((s) => s.id === id);
  const [filter, setFilter] = useState("");
  const [confirm, setConfirm] = useState(false);
  if (!space) return null;
  const choices = (
    title: string,
    field: "projectKeys" | "groupIds",
    available: ReadonlyMap<string, string>,
  ) => {
    const selected = new Set(space[field]);
    const keys = [...new Set([...available.keys(), ...selected])];
    const labelFor = (key: string) => available.get(key) ?? `Unavailable · ${key}`;
    const matching = keys
      .filter((key) => labelFor(key).toLowerCase().includes(filter.trim().toLowerCase()))
      .sort((a, b) => labelFor(a).localeCompare(labelFor(b)));
    return (
      <fieldset className="min-w-0">
        <legend className="mb-1 text-xs font-medium text-muted-foreground">
          {title} · {selected.size}
        </legend>
        <div className="max-h-60 overflow-y-auto">
          {matching.length === 0 && (
            <p className="py-2 text-xs text-muted-foreground">
              {filter ? "No matches" : "None available"}
            </p>
          )}
          {matching.map((key) => (
            <label
              key={key}
              className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-sm hover:bg-accent"
            >
              <input
                type="checkbox"
                className="size-3.5 shrink-0 accent-primary"
                checked={selected.has(key)}
                onChange={() => store.toggleMember(id, field, key)}
              />
              <span className="break-all">{labelFor(key)}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  };
  return (
    <SettingsSection
      title="Edit Space"
      description={
        space.rest
          ? "Lists threads whose project and group are both outside your other Spaces. Membership updates automatically."
          : "Choose whole projects or individual thread groups. New threads in either appear automatically."
      }
    >
      <div className="flex flex-col gap-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            key={space.name}
            className={inputStyle + " flex-1"}
            aria-label="Space name"
            defaultValue={space.name}
            onBlur={(event) => {
              const input = event.currentTarget;
              input.value = input.value.trim() || space.name;
              store.renameSpace(id, input.value);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.stopPropagation();
                e.currentTarget.value = space.name;
              }
              if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
            }}
          />
          {confirm ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="destructive" onClick={() => store.removeSpace(id)}>
                Delete Space
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost-destructive" onClick={() => setConfirm(true)}>
              <Trash2Icon />
              Delete
            </Button>
          )}
        </div>
        {!space.rest && (
          <>
            <input
              type="search"
              className={inputStyle}
              value={filter}
              onChange={(e) => setFilter(e.currentTarget.value)}
              aria-label="Find projects or groups"
              placeholder="Find projects or groups"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              {choices("Projects", "projectKeys", projects)}
              {choices("Thread groups", "groupIds", groups)}
            </div>
          </>
        )}
      </div>
    </SettingsSection>
  );
}

function AutomationsSpaceSection() {
  const enabled = useSidebarSpacesStore((state) => state.automationsSpaceEnabled);
  const setEnabled = useSidebarSpacesStore((state) => state.setAutomationsSpaceEnabled);
  return (
    <SettingsSection
      id="automations-space"
      title="Automations Space"
      description="A pill at the end of the Space bar that lists every automation, whatever the Filters and hidden rules say."
    >
      <label className="flex items-center justify-between gap-3 p-3 text-sm">
        Show the Automations pill
        <Switch checked={enabled} onCheckedChange={(checked) => setEnabled(checked === true)} />
      </label>
    </SettingsSection>
  );
}

const PREVIEW_COUNT = 3;

/** Hidden rules and the projects and threads hidden one by one from the sidebar (tkstang/sidebar-attention). */
function HiddenThreadsSection(props: {
  projectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const rules = useSidebarSpacesStore((state) => state.hiddenRules);
  const addRule = useSidebarSpacesStore((state) => state.addHiddenRule);
  // A rule made from the sidebar, or just added, opens focused with its preview.
  const [focusRuleId, setFocusRuleId] = useState(
    () => useSidebarSpacesStore.getState().focusedRuleId,
  );
  const [activeRuleId, setActiveRuleId] = useState(focusRuleId);
  const listed = props.threads.filter((thread) => thread.archivedAt === null);
  const projectNames = pickableProjectGroups(props.projectGroups).map((group) => group.displayName);
  return (
    <SettingsSection
      id="hidden-threads"
      title="Hidden threads"
      description="Hide projects or threads whose name matches a rule. Case-insensitive unless you turn on Aa. Use Filters in the sidebar to show them again. Threads waiting on you still appear in Needs input."
    >
      <div className="flex flex-col gap-1 p-2">
        {rules.map((rule) => (
          <HiddenRuleRow
            key={rule.id}
            rule={rule}
            active={rule.id === activeRuleId}
            autoFocus={rule.id === focusRuleId}
            onActivate={() => setActiveRuleId(rule.id)}
            candidates={
              rule.target === "project" ? projectNames : listed.map((thread) => thread.title)
            }
          />
        ))}
        <div className="p-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const id = addRule();
              setActiveRuleId(id);
              setFocusRuleId(id);
            }}
          >
            <PlusIcon />
            Add rule
          </Button>
        </div>
      </div>
      <HiddenIndividually projectGroups={props.projectGroups} threads={props.threads} />
    </SettingsSection>
  );
}

function HiddenRuleRow(props: {
  rule: HiddenRule;
  active: boolean;
  autoFocus: boolean;
  onActivate: () => void;
  /** Project display names or thread titles, as the rule's target reads them. */
  candidates: ReadonlyArray<string>;
}) {
  const { rule } = props;
  const update = useSidebarSpacesStore((state) => state.updateHiddenRule);
  const remove = useSidebarSpacesStore((state) => state.removeHiddenRule);
  const setFocusedRuleId = useSidebarSpacesStore((state) => state.setFocusedRuleId);
  // The pattern saves on blur or Enter, so a half-typed one never hides the whole list.
  const [draft, setDraft] = useState(rule.pattern);
  const { regex, error } = compileHiddenRule({ pattern: draft, caseSensitive: rule.caseSensitive });
  const matches = regex === null ? [] : props.candidates.filter((text) => regex.test(text));
  const noun = rule.target === "project" ? "project" : "thread";
  const commit = () => {
    if (draft !== rule.pattern) update(rule.id, { pattern: draft });
  };
  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 rounded-md px-1.5 py-1.5",
        props.active && "bg-muted/50",
        !rule.enabled && "opacity-60",
      )}
      onFocus={props.onActivate}
    >
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={inputStyle}
          aria-label="Rule tests"
          value={rule.target}
          onChange={(e) =>
            update(rule.id, { target: e.currentTarget.value === "project" ? "project" : "thread" })
          }
        >
          <option value="project">Project name</option>
          <option value="thread">Thread title</option>
        </select>
        <input
          autoFocus={props.autoFocus}
          className={cn(inputStyle, "flex-1 font-mono", error !== null && "border-destructive")}
          aria-label="Pattern"
          aria-invalid={error !== null}
          placeholder="Regular expression"
          spellCheck={false}
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={() => {
            commit();
            setFocusedRuleId(null);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setDraft(rule.pattern);
          }}
        />
        <button
          type="button"
          aria-pressed={rule.caseSensitive}
          aria-label="Case-sensitive"
          onClick={() => update(rule.id, { caseSensitive: !rule.caseSensitive })}
          className={cn(
            "h-8 shrink-0 cursor-pointer rounded-md border px-2 text-xs font-medium",
            rule.caseSensitive
              ? "border-primary bg-primary/10 text-primary"
              : "border-input text-muted-foreground hover:bg-muted",
          )}
        >
          Aa
        </button>
        <select
          className={inputStyle}
          aria-label="Action"
          value={rule.action}
          onChange={(e) =>
            update(rule.id, {
              action: e.currentTarget.value === "automation" ? "automation" : "hide",
            })
          }
        >
          <option value="hide">Hide</option>
          <option value="automation">Treat as automation</option>
        </select>
        <span
          className={cn(
            "w-24 shrink-0 text-xs tabular-nums",
            error !== null ? "text-destructive-foreground" : "text-muted-foreground",
          )}
        >
          {error !== null
            ? "Invalid pattern"
            : `${matches.length} ${matches.length === 1 ? noun : `${noun}s`}`}
        </span>
        <Switch
          size="sm"
          aria-label="Rule enabled"
          checked={rule.enabled}
          onCheckedChange={(checked) => update(rule.id, { enabled: checked === true })}
        />
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label="Delete rule"
          onClick={() => remove(rule.id)}
        >
          <XIcon />
        </Button>
      </div>
      {error !== null ? (
        <p className="px-1 text-xs text-destructive-foreground">Invalid: {error}</p>
      ) : props.active && matches.length > 0 ? (
        <p className="truncate px-1 text-xs text-muted-foreground">
          Matches {matches.length} {matches.length === 1 ? noun : `${noun}s`}:{" "}
          {matches.slice(0, PREVIEW_COUNT).join(" · ")}
          {matches.length > PREVIEW_COUNT ? ` · +${matches.length - PREVIEW_COUNT} more` : ""}
        </p>
      ) : null}
    </div>
  );
}

function HiddenIndividually(props: {
  projectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const hiddenProjectKeys = useSidebarSpacesStore((state) => state.hiddenProjectKeys);
  const hiddenThreadKeys = useSidebarSpacesStore((state) => state.hiddenThreadKeys);
  const setProjectsHidden = useSidebarSpacesStore((state) => state.setProjectsHidden);
  const setThreadHidden = useSidebarSpacesStore((state) => state.setThreadHidden);
  const projectByKey = new Map<
    string,
    { group: SidebarProjectSnapshot; member: SidebarProjectSnapshot["memberProjects"][number] }
  >(
    props.projectGroups.flatMap((group) =>
      group.memberProjects.map(
        (member) => [`${member.environmentId}:${member.id}`, { group, member }] as const,
      ),
    ),
  );
  const threadByKey = new Map(
    props.threads.map(
      (thread) =>
        [scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread] as const,
    ),
  );
  const rows = [
    ...hiddenProjectKeys.map((key) => {
      const found = projectByKey.get(key);
      return {
        key: `project:${key}`,
        kind: "Project",
        name: found?.group.displayName ?? "Unavailable project",
        context: found?.member.environmentLabel ?? key,
        unhide: () => setProjectsHidden([key], false),
      };
    }),
    ...hiddenThreadKeys.map((key) => {
      const thread = threadByKey.get(key);
      const project =
        thread === undefined
          ? undefined
          : projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
      return {
        key: `thread:${key}`,
        kind: "Thread",
        name: thread?.title ?? "Unavailable thread",
        context: project?.group.displayName ?? key,
        unhide: () => setThreadHidden(key, false),
      };
    }),
  ];
  return (
    <div className="flex flex-col gap-1 border-t border-border p-3">
      <p className="text-sm font-medium">Hidden individually</p>
      <p className="text-xs text-muted-foreground">
        Added from the sidebar&apos;s right-click menu. Kept by id, so renaming doesn&apos;t unhide
        them.
      </p>
      {rows.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">Nothing hidden individually</p>
      ) : (
        rows.map((row) => (
          <div key={row.key} className="flex items-center gap-3 py-1 text-sm">
            <span className="w-14 shrink-0 text-xs text-muted-foreground">{row.kind}</span>
            <span className="min-w-0 flex-1 truncate">
              {row.name}
              <span className="text-muted-foreground"> · {row.context}</span>
            </span>
            <Button size="sm" variant="outline" onClick={row.unhide}>
              Unhide
            </Button>
          </div>
        ))
      )}
    </div>
  );
}
