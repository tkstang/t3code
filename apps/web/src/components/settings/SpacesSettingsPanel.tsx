/* oxlint-disable t3code/no-untranslated-copy -- English-only fork */
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { useQuietThreadShells } from "~/state/entities";
import { threadIdOfKey } from "../sidebar/spaces/sidebarSpaces.logic";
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
  const threadTitles = new Map<string, string>();
  for (const thread of threads) {
    if (thread.group && thread.archivedAt === null) groups.set(thread.group.id, thread.group.name);
    // By thread id: a listed thread is found on whichever machine it loaded from.
    threadTitles.set(thread.id, thread.title);
  }
  return (
    <SettingsPageContainer>
      <SpacesEditor
        projects={new Map(projects.map((p) => [p.projectKey, p.displayName]))}
        groups={groups}
        threadTitles={threadTitles}
      />
      <AutomationsSpaceSection />
      <SpaceSwitchingSection />
    </SettingsPageContainer>
  );
}

function SpacesEditor({
  projects,
  groups,
  threadTitles,
}: {
  projects: ReadonlyMap<string, string>;
  groups: ReadonlyMap<string, string>;
  threadTitles: ReadonlyMap<string, string>;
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
                    : `${space.projectKeys.length} ${space.projectKeys.length === 1 ? "project" : "projects"} · ${space.groupIds?.length ?? 0} ${space.groupIds?.length === 1 ? "group" : "groups"}${space.threadKeys?.length ? ` · ${space.threadKeys.length} ${space.threadKeys.length === 1 ? "thread" : "threads"}` : ""}`}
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
      {active && (
        <SpaceEditor
          key={active.id}
          id={active.id}
          projects={projects}
          groups={groups}
          threadTitles={threadTitles}
        />
      )}
    </>
  );
}

function SpaceEditor({
  id,
  projects,
  groups,
  threadTitles,
}: {
  id: string;
  projects: ReadonlyMap<string, string>;
  groups: ReadonlyMap<string, string>;
  threadTitles: ReadonlyMap<string, string>;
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
          : "Choose whole projects or individual thread groups. New threads in either appear automatically. Add a single thread from its right-click menu."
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
            {space.threadKeys?.length ? (
              <ThreadMembers
                spaceId={id}
                spaceName={space.name}
                threadKeys={space.threadKeys}
                threadTitles={threadTitles}
              />
            ) : null}
          </>
        )}
      </div>
    </SettingsSection>
  );
}

/** Threads the Space lists directly; one that no longer loads reads as unavailable. */
function ThreadMembers(props: {
  spaceId: string;
  spaceName: string;
  threadKeys: readonly string[];
  threadTitles: ReadonlyMap<string, string>;
}) {
  const toggleMember = useSidebarSpacesStore((state) => state.toggleMember);
  return (
    <section className="min-w-0">
      <h3 className="mb-1 text-xs font-medium text-muted-foreground">
        Threads · {props.threadKeys.length}
      </h3>
      <ul>
        {props.threadKeys.map((key) => {
          const label = props.threadTitles.get(threadIdOfKey(key)) ?? `Unavailable · ${key}`;
          return (
            <li
              key={key}
              className="flex items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-accent"
            >
              <span className="min-w-0 flex-1 break-all">{label}</span>
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={`Remove ${label} from ${props.spaceName}`}
                onClick={() => toggleMember(props.spaceId, "threadKeys", key)}
              >
                <XIcon />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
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

function SpaceSwitchingSection() {
  const enabled = useSidebarSpacesStore((state) => state.swipeEnabled);
  const setEnabled = useSidebarSpacesStore((state) => state.setSwipeEnabled);
  return (
    <SettingsSection
      id="space-switching"
      title="Switching Spaces"
      description="Swipe sideways over the sidebar to move between Spaces. Ctrl+Alt+arrows and Ctrl+Alt+0–9 work either way."
    >
      <label className="flex items-center justify-between gap-3 p-3 text-sm">
        Swipe to switch Spaces
        <Switch checked={enabled} onCheckedChange={(checked) => setEnabled(checked === true)} />
      </label>
    </SettingsSection>
  );
}
