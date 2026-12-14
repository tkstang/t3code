/* oxlint-disable t3code/no-untranslated-copy -- English-only fork */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedProjectRef, ThreadGroup } from "@t3tools/contracts";
import { LayersIcon, ListTreeIcon } from "lucide-react";

import { useComposerDraftStore, type DraftId } from "~/composerDraftStore";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useUiStateStore } from "~/uiStateStore";
import { ComposerContextLabel } from "../../ComposerContextLabel";
import { resolveHeldSelection, spaceListsThread } from "../../sidebar/spaces/sidebarSpaces.logic";
import { useSidebarSpacesStore } from "../../sidebar/spaces/sidebarSpacesStore";
import { InlineButton } from "../../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../../ui/menu";
import { Separator } from "../../ui/separator";
import { ComposerControl } from "../ComposerControl";
import { useComposerMenuProps } from "../composerEventScope";
import type { PickerSpaceScope } from "./useHeldSpacePickerScope";
import { formatLandsIn, resolveHeldSpaceHint, resolveLandingSpaces } from "./newThreadPicker.logic";

const NO_GROUP = "";

/** Whether the draft's machine has Labs → Thread groups on; off, a launch ignores the group. */
function useThreadGroupsEnabled(environmentId: EnvironmentId | null): boolean {
  const { environments } = useEnvironments();
  return (
    environmentId !== null &&
    environments.find((entry) => entry.environmentId === environmentId)?.serverConfig?.settings
      .threadGroupsEnabled === true
  );
}

function useDraftGroup(draftId: DraftId): ThreadGroup | null {
  return useComposerDraftStore((store) => store.getDraftSession(draftId)?.group ?? null);
}

/** Sets the draft's group in place, so the workspace and model chosen so far stay. */
function setDraftGroup(draftId: DraftId, group: ThreadGroup | null) {
  const store = useComposerDraftStore.getState();
  const session = store.getDraftSession(draftId);
  if (session === null || session.promotedTo != null) return;
  store.setLogicalProjectDraftThreadId(
    session.logicalProjectKey,
    scopeProjectRef(session.environmentId, session.projectId),
    draftId,
    { threadId: session.threadId, group },
  );
}

/** The new thread's group, first in the composer strip. Hidden while Thread groups is off. */
export function NewThreadGroupPicker(props: {
  readonly draftId: DraftId;
  readonly environmentId: EnvironmentId;
}) {
  const enabled = useThreadGroupsEnabled(props.environmentId);
  const group = useDraftGroup(props.draftId);
  const menuProps = useComposerMenuProps();
  if (!enabled) return null;
  const label = group?.name ?? "No group";
  return (
    <div className="flex min-w-0 shrink items-center gap-1">
      <Menu>
        <MenuTrigger
          render={<ComposerControl size="xs" />}
          className="min-w-0 shrink justify-start"
          aria-label={`Group: ${label}`}
          data-composer-context-control
        >
          <ListTreeIcon className="size-3 shrink-0" aria-hidden />
          <ComposerContextLabel>{label}</ComposerContextLabel>
        </MenuTrigger>
        <MenuPopup align="start" side="top" className="max-h-80" {...menuProps}>
          <GroupChoices draftId={props.draftId} current={group} />
        </MenuPopup>
      </Menu>
      <Separator orientation="vertical" className="mx-0.5 h-3.5!" data-composer-context-control />
    </div>
  );
}

/** Mounted only while the menu is open, so the composer does not follow every thread change. */
function GroupChoices(props: { readonly draftId: DraftId; readonly current: ThreadGroup | null }) {
  const threads = useQuietThreadShells();
  // The client knows groups only through loaded threads, as Settings → Spaces does.
  const names = new Map<string, string>();
  for (const thread of threads) {
    if (thread.group && thread.archivedAt === null) names.set(thread.group.id, thread.group.name);
  }
  if (props.current !== null) names.set(props.current.id, props.current.name);
  const groups = [...names].toSorted(([, a], [, b]) => a.localeCompare(b));
  return (
    <MenuRadioGroup
      value={props.current?.id ?? NO_GROUP}
      onValueChange={(id: string) => {
        const name = names.get(id);
        setDraftGroup(props.draftId, id === NO_GROUP || name === undefined ? null : { id, name });
      }}
    >
      <MenuRadioItem value={NO_GROUP} closeOnClick>
        No group
      </MenuRadioItem>
      {groups.map(([id, name]) => (
        <MenuRadioItem key={id} value={id} closeOnClick>
          <span className="flex min-w-0 items-center gap-1.5">
            <ListTreeIcon className="size-3 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{name}</span>
          </span>
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
}

/**
 * "Lands in: <Spaces>" under the new-thread headline, from the draft's group and project by the
 * sidebar's membership rules, and the one way to add the project to the held Space it misses.
 */
export function NewThreadLandsIn(props: {
  readonly draftId: DraftId | null;
  readonly activeProjectRef: ScopedProjectRef | null;
  readonly activeProjectGroup: SidebarProjectSnapshot | null;
  readonly pickableGroups: readonly SidebarProjectSnapshot[];
}) {
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  const selection = useSidebarSpacesStore((state) => state.selection);
  const persistedScopeKeys = useUiStateStore((ui) => ui.sidebarProjectScopeKeys);
  const groupsEnabled = useThreadGroupsEnabled(props.activeProjectRef?.environmentId ?? null);
  const draftGroup = useComposerDraftStore((store) =>
    props.draftId ? (store.getDraftSession(props.draftId)?.group ?? null) : null,
  );
  // The draft's thread id is the sent thread's, so a Space can list the draft directly.
  const draftThreadId = useComposerDraftStore((store) =>
    props.draftId ? (store.getDraftSession(props.draftId)?.threadId ?? null) : null,
  );
  const { activeProjectRef, activeProjectGroup } = props;
  if (spaces.length === 0 || activeProjectRef === null) return null;
  const draftThreadKey =
    draftThreadId === null ? null : `${activeProjectRef.environmentId}:${draftThreadId}`;
  const members = new Map(
    props.pickableGroups.map((group) => [
      group.projectKey,
      group.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
    ]),
  );
  const landing = resolveLandingSpaces({
    spaces,
    pickableKeys: props.pickableGroups.map((group) => group.projectKey),
    memberProjectKeys: (key) => members.get(key) ?? [],
    row: {
      environmentId: activeProjectRef.environmentId,
      projectId: activeProjectRef.projectId,
      group: groupsEnabled ? draftGroup : null,
      ...(draftThreadId === null ? {} : { threadId: draftThreadId }),
    },
  });
  const hint = resolveHeldSpaceHint({
    heldSpace: resolveHeldSelection({ spaces, selection }, persistedScopeKeys)?.space ?? null,
    landing,
    projectKey: activeProjectGroup?.projectKey ?? null,
  });
  return (
    <div className="pointer-events-auto mt-2 flex max-w-full flex-col items-center gap-1 text-muted-foreground text-sm">
      <p className="flex max-w-full items-center gap-1.5">
        <LayersIcon aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 truncate">Lands in: {formatLandsIn(landing)}</span>
        {draftThreadKey === null ? null : <DraftSpaceMenu threadKey={draftThreadKey} />}
      </p>
      {hint === null || activeProjectGroup === null ? null : (
        <p className="flex max-w-full flex-wrap items-center justify-center gap-x-1.5 text-xs">
          <span>Not in {hint.spaceName}.</span>
          <InlineButton
            tone="muted"
            onClick={() =>
              useSidebarSpacesStore
                .getState()
                .toggleMember(hint.spaceId, "projectKeys", hint.projectKey)
            }
          >
            Add {activeProjectGroup.displayName} to {hint.spaceName}
          </InlineButton>
          {draftThreadKey === null ? null : (
            <>
              <span aria-hidden>·</span>
              <InlineButton
                tone="muted"
                onClick={() =>
                  useSidebarSpacesStore
                    .getState()
                    .toggleMember(hint.spaceId, "threadKeys", draftThreadKey)
                }
              >
                Add this thread
              </InlineButton>
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** Lists the new thread in a Space directly, whatever its project and group. */
function DraftSpaceMenu(props: { readonly threadKey: string }) {
  const spaces = useSidebarSpacesStore((state) => state.spaces).filter((space) => !space.rest);
  if (spaces.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger render={<InlineButton tone="muted" />}>Add to Space</MenuTrigger>
      <MenuPopup align="center">
        {spaces.map((space) => (
          <MenuCheckboxItem
            key={space.id}
            checked={spaceListsThread(space, props.threadKey)}
            onCheckedChange={() =>
              useSidebarSpacesStore.getState().toggleMember(space.id, "threadKeys", props.threadKey)
            }
          >
            {space.name}
          </MenuCheckboxItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** Under the project picker's search: which projects it lists, and the switch to the others. */
export function PickerSpaceScopeToggle(props: { readonly scope: PickerSpaceScope }) {
  const { scope } = props;
  if (scope.spaceName === null) return null;
  return (
    <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5 text-muted-foreground text-xs">
      <span className="min-w-0 truncate">
        {scope.showAll ? "All projects" : `Projects in ${scope.spaceName}`}
      </span>
      <InlineButton
        tone="muted"
        // Keeps focus in the search field, so the picker stays open and typing continues.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => scope.setShowAll(!scope.showAll)}
      >
        {scope.showAll ? `Only ${scope.spaceName}` : "Show all projects"}
      </InlineButton>
    </div>
  );
}
