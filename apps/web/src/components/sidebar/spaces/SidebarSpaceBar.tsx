/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization; translating would add keys to all 11 locale catalogs, a rebase conflict on every nightly */
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { CalendarClockIcon, EllipsisIcon, FunnelIcon } from "lucide-react";
import { useEffect, useState, type MouseEvent, type ReactNode, type RefObject } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { readLocalApi } from "~/localApi";
// custom: a Space in its own window (tkstang/space-window)
import { openSpaceInWindow } from "~/spaceWindowActions";
import { threadPopoutsSupported } from "~/threadPopoutStore";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { cn } from "~/lib/utils";
import { NEEDS_INPUT_INDIGO } from "../../Sidebar.logic";
import { useUiStateStore } from "~/uiStateStore";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../../ui/menu";
import {
  ALL_SPACE_ID,
  AUTOMATIONS_SPACE_ID,
  countSpaceNeedsInput,
  isEmptySpaceKey,
  isHeldSpaceEmpty,
  planSpaceSync,
  resolveActiveSpaceId,
  resolveHeldSelection,
  spaceSelectionKeys,
  spaceOrder,
  stepSpace,
} from "./sidebarSpaces.logic";
import { type SidebarFilterKey, useSidebarSpacesStore } from "./sidebarSpacesStore";
import { resolveSpaceNarrowing } from "./spaceNarrowing.logic";
import { useSpaceSwitchGestures } from "./useSpaceSwitchGestures";

/**
 * Personal customization: a row of Spaces over the project filter, the built-in Automations
 * Space and the Filters button. Selecting a Space writes the project scope through `onSetProjectScopeKeys`,
 * the same path the project filter menu uses, and records the selection, which holds until
 * the filter changes by other means.
 */
export function SidebarSpaceBar(props: {
  readonly scopeGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly projectScopeKeys: ReadonlyArray<string>;
  readonly onSetProjectScopeKeys: (keys: readonly string[]) => void;
  readonly gestureContainerRef: RefObject<HTMLElement | null>;
  /** Threads in Needs Input across every Space, for each pill's badge. */
  readonly needsInputThreads: readonly EnvironmentThreadShell[];
  /** Rows the filters leave out of every Space. */
  readonly filteredKeys: ReadonlySet<string>;
  /** Every automation thread, for the Automations pill's badge. */
  readonly automationKeys: ReadonlySet<string>;
  /** What each Filters toggle would bring back. */
  readonly hiddenProjectCount: number;
  readonly hiddenThreadCount: number;
  readonly automationCount: number;
}) {
  const navigate = useNavigate();
  const store = useSidebarSpacesStore();
  const [naming, setNaming] = useState(false);
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [draftName, setDraftName] = useState("");
  const persistedScopeKeys = useUiStateStore((ui) => ui.sidebarProjectScopeKeys);
  const setPersistedScopeKeys = useUiStateStore((ui) => ui.setSidebarProjectScopeKeys);
  const pickableKeys = props.scopeGroups.map((group) => group.projectKey);
  const activeId = resolveActiveSpaceId(store, persistedScopeKeys);
  const membersByGroupKey = new Map(
    props.scopeGroups.map((group) => [
      group.projectKey,
      group.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
    ]),
  );
  const needsInputBySpace = countSpaceNeedsInput({
    spaces: store.spaces,
    pickableKeys,
    memberProjectKeys: (key) => membersByGroupKey.get(key) ?? [],
    threads: props.needsInputThreads.map((thread) => ({
      key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      id: thread.id,
      environmentId: thread.environmentId,
      projectId: thread.projectId,
      group: thread.group,
    })),
    hiddenKeys: props.filteredKeys,
    automationKeys: store.automationsSpaceEnabled ? props.automationKeys : undefined,
  });
  const activeSpace = store.spaces.find((space) => space.id === activeId) ?? null;
  const held = resolveHeldSelection(store, persistedScopeKeys);
  const activeSpaceIsEmpty = isHeldSpaceEmpty(held);
  // The held Space's pill marks a narrowing made from the header dropdown.
  const narrowedSpaceId =
    held !== null && resolveSpaceNarrowing(held.space, store.narrowing) !== null
      ? held.space.id
      : null;
  // An empty Space's placeholder is no project, so it is never saved into a Space.
  const savableScopeKeys = props.projectScopeKeys.filter((key) => !isEmptySpaceKey(key));

  // A held Space follows its projects as hosts connect and projects are added or claimed.
  const syncKeys = planSpaceSync(store, persistedScopeKeys, pickableKeys);
  const syncKey = syncKeys === null ? null : JSON.stringify(syncKeys);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- rewrites the persisted project scope when the selected Space's live membership changes
  useEffect(() => {
    if (syncKey === null) return;
    const state = useSidebarSpacesStore.getState();
    if (state.selection === null) return;
    const keys = JSON.parse(syncKey) as string[];
    state.setSelection({ spaceId: state.selection.spaceId, appliedKeys: keys });
    setPersistedScopeKeys(keys);
  }, [syncKey, setPersistedScopeKeys]);

  const selectSpace = (id: string): boolean => {
    // Picking any pill, the held one included, lists the whole Space again.
    if (id !== AUTOMATIONS_SPACE_ID || store.automationsSpaceEnabled) store.setNarrowing(null);
    if (id === ALL_SPACE_ID) {
      store.setSelection(null);
      props.onSetProjectScopeKeys([]);
      return true;
    }
    // Automations lists every project, so it holds the All scope with its own selection.
    if (id === AUTOMATIONS_SPACE_ID) {
      if (!store.automationsSpaceEnabled) return false;
      store.setSelection({ spaceId: AUTOMATIONS_SPACE_ID, appliedKeys: [] });
      props.onSetProjectScopeKeys([]);
      return true;
    }
    const state = useSidebarSpacesStore.getState();
    const space = state.spaces.find((candidate) => candidate.id === id);
    if (!space) return false;
    const keys = spaceSelectionKeys(space, state.spaces, pickableKeys);
    state.setSelection({ spaceId: space.id, appliedKeys: keys });
    props.onSetProjectScopeKeys(keys);
    return true;
  };

  useSpaceSwitchGestures({
    containerRef: props.gestureContainerRef,
    swipeEnabled: store.swipeEnabled && (store.spaces.length > 0 || store.automationsSpaceEnabled),
    // Automations comes last, after the Spaces, for swipes and shortcuts alike.
    onStep: (direction) => {
      const next = stepSpace(store.spaces, activeId, direction, store.automationsSpaceEnabled);
      return next !== null && selectSpace(next);
    },
    onPick: (index) => {
      const id = spaceOrder(store.spaces, store.automationsSpaceEnabled)[index];
      return id !== undefined && selectSpace(id);
    },
  });

  const commitName = () => {
    if (!naming) return;
    const id = store.addSpace(draftName, savableScopeKeys);
    setNaming(false);
    setDraftName("");
    if (id !== null) selectSpace(id);
  };

  // Deleting asks first, as Settings does (Thomas, 2026-12-14).
  const confirmRemoveSpace = async (space: { readonly id: string; readonly name: string }) => {
    const api = readLocalApi();
    if (!api) return;
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(
        [
          `Delete ${space.name}?`,
          "Its projects, thread groups and threads stay; only the Space is removed.",
        ].join("\n"),
        { variant: "destructive" },
      ),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    useSidebarSpacesStore.getState().removeSpace(space.id);
  };

  const openSpaceMenu = async (event: MouseEvent<HTMLButtonElement>, id: string) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const index = store.spaces.findIndex((space) => space.id === id);
    const clicked = await settlePromise(() =>
      api.contextMenu.show(
        [
          ...(index < 0
            ? []
            : [
                // custom: desktop only, like thread pop-outs (tkstang/space-window)
                ...(threadPopoutsSupported
                  ? [{ id: "new-window", label: "Open in new window" }]
                  : []),
                { id: "rename", label: "Rename Space…" },
                { id: "left", label: "Move left", disabled: index === 0 },
                { id: "right", label: "Move right", disabled: index === store.spaces.length - 1 },
              ]),
          { id: "manage", label: "Manage Spaces…", separatorBefore: index >= 0 },
        ],
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf(event),
      ),
    );
    if (clicked._tag === "Failure") return;
    const action = clicked.value;
    if (action === "manage") return void navigate({ to: "/settings/spaces" });
    // A native menu can outlive an edit in another window.
    const current = useSidebarSpacesStore.getState().spaces.find((space) => space.id === id);
    if (!current) return;
    if (action === "new-window") return openSpaceInWindow(id);
    if (action === "rename") setRename({ id, name: current.name });
    if (action === "left" || action === "right") store.moveSpace(id, action === "left" ? -1 : 1);
  };

  const filtersOn =
    store.showHiddenProjects ||
    store.showHiddenThreads ||
    store.showAutomations ||
    store.needsInputEverySpace ||
    store.workingEverySpace;
  const filterSwitch = (filter: SidebarFilterKey, label: string, count?: number) => (
    <MenuCheckboxItem
      variant="switch"
      checked={store[filter]}
      onCheckedChange={(checked) => store.setFilter(filter, checked === true)}
    >
      <span className="flex items-center gap-2">
        {label}
        {count === undefined ? null : (
          <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
        )}
      </span>
    </MenuCheckboxItem>
  );

  // custom: iconOnly keeps the label for screen readers and the tooltip (tkstang/sidebar-attention)
  const pill = (id: string, label: string, icon?: ReactNode, iconOnly = false) => {
    const needsInput = needsInputBySpace.get(id) ?? 0;
    const button = (
      <button
        key={id}
        type="button"
        aria-pressed={activeId === id}
        onClick={() => selectSpace(id)}
        onContextMenu={(event) => void openSpaceMenu(event, id)}
        onKeyDown={openContextMenuFromKeyboard}
        className={cn(
          "inline-flex h-6 max-w-full shrink-0 cursor-pointer items-center gap-1 rounded-md text-xs font-medium transition-colors",
          iconOnly ? "px-1.5" : "px-2",
          activeId === id
            ? "bg-sidebar-row-active text-sidebar-foreground"
            : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
        )}
      >
        {icon}
        <span className={iconOnly ? "sr-only" : "min-w-0 truncate"}>{label}</span>
        {narrowedSpaceId === id ? (
          <span
            data-custom="sidebar-space-narrowed"
            className="size-1.5 shrink-0 rounded-full bg-current opacity-60"
          >
            <span className="sr-only">{`, narrowed`}</span>
          </span>
        ) : null}
        {needsInput > 0 ? (
          <span
            data-custom="sidebar-space-needs-input"
            className={cn(
              "inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-3xs leading-none font-semibold tabular-nums",
              NEEDS_INPUT_INDIGO.badge,
            )}
          >
            {needsInput}
            <span className="sr-only">{needsInput === 1 ? ` needs input` : ` need input`}</span>
          </span>
        ) : null}
      </button>
    );
    return iconOnly ? (
      <SharedTooltipTrigger key={id} render={button} label={label} side="bottom" />
    ) : (
      button
    );
  };

  return (
    <div className="flex items-center gap-1 px-1 pt-1" data-custom="sidebar-space-bar">
      <div className="flex max-h-20 min-w-0 flex-1 flex-wrap items-center gap-0.5 overflow-x-hidden overflow-y-auto">
        {pill(ALL_SPACE_ID, `All`)}
        {store.spaces.map((space) => pill(space.id, space.name))}
        {store.automationsSpaceEnabled
          ? pill(
              AUTOMATIONS_SPACE_ID,
              `Automations`,
              <CalendarClockIcon className="size-3.5" />,
              true,
            )
          : null}
        {activeId === null ? (
          <span className="shrink-0 px-1 text-2xs text-sidebar-muted-foreground">{`Custom`}</span>
        ) : null}
        {activeSpaceIsEmpty ? (
          <span className="shrink-0 px-1 text-2xs text-sidebar-muted-foreground">{`No projects`}</span>
        ) : null}
        {naming ? (
          <input
            autoFocus
            value={draftName}
            placeholder="Space name"
            aria-label={`New Space name`}
            onChange={(event) => setDraftName(event.currentTarget.value)}
            onBlur={commitName}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitName();
              if (event.key === "Escape") setNaming(false);
            }}
            className="h-6 w-24 min-w-0 rounded-md border border-sidebar-border bg-transparent px-1.5 text-xs outline-none"
          />
        ) : null}
      </div>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={filtersOn ? `Filters, some on` : `Filters`}
              data-custom="sidebar-filters-button"
              className={cn(
                "relative grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                filtersOn ? "text-sidebar-foreground" : "text-sidebar-muted-foreground",
              )}
            />
          }
        >
          <FunnelIcon className="size-3" />
          {filtersOn ? (
            <span
              aria-hidden
              className={cn(
                "absolute end-0 top-0 size-1.5 rounded-full ring-1 ring-sidebar",
                NEEDS_INPUT_INDIGO.dot,
              )}
            />
          ) : null}
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>{`Filters`}</MenuGroupLabel>
            {filterSwitch("showHiddenProjects", `Show hidden projects`, props.hiddenProjectCount)}
            {filterSwitch("showHiddenThreads", `Show hidden threads`, props.hiddenThreadCount)}
            {filterSwitch("showAutomations", `Show automations`, props.automationCount)}
          </MenuGroup>
          <MenuSeparator />
          {/* custom: rows from other Spaces join the held one (tkstang/every-space) */}
          <MenuGroup>
            <MenuGroupLabel>{`Every Space`}</MenuGroupLabel>
            {filterSwitch("needsInputEverySpace", `Needs input from all Spaces`)}
            {filterSwitch("workingEverySpace", `Working from all Spaces`)}
          </MenuGroup>
          <MenuSeparator />
          <MenuItem
            onClick={() => void navigate({ to: "/settings/sidebar", hash: "hidden-threads" })}
          >
            <MenuItemLabel>{`Edit hidden rules…`}</MenuItemLabel>
          </MenuItem>
        </MenuPopup>
      </Menu>
      {rename && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setRename(null);
          }}
        >
          <DialogPopup className="max-w-sm">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (!rename.name.trim()) return;
                store.renameSpace(rename.id, rename.name);
                setRename(null);
              }}
            >
              <DialogHeader>
                <DialogTitle>Rename Space</DialogTitle>
              </DialogHeader>
              <div className="px-6 pb-6">
                <Input
                  autoFocus
                  aria-label="Space name"
                  value={rename.name}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setRename({ ...rename, name: event.currentTarget.value })}
                />
              </div>
              <DialogFooter>
                <DialogClose render={<Button type="button" variant="outline" />}>
                  Cancel
                </DialogClose>
                <Button type="submit" disabled={!rename.name.trim()}>
                  Save
                </Button>
              </DialogFooter>
            </form>
          </DialogPopup>
        </Dialog>
      )}
      <Menu>
        <MenuTrigger
          // A plain button: Button's coarse-pointer hit area would cover the header's New thread.
          render={
            <button
              type="button"
              aria-label="Spaces"
              className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
            />
          }
        >
          <EllipsisIcon className="size-3" />
        </MenuTrigger>
        <MenuPopup align="end">
          {store.spaces.length > 0 || store.automationsSpaceEnabled ? (
            <>
              <MenuGroup>
                <MenuGroupLabel>{`Switch Space`}</MenuGroupLabel>
                {/* The menu also shows full names for truncated pills. */}
                <MenuRadioGroup value={activeId ?? ""} onValueChange={(id) => selectSpace(id)}>
                  <MenuRadioItem value={ALL_SPACE_ID}>{`All`}</MenuRadioItem>
                  {store.spaces.map((space) => (
                    <MenuRadioItem key={space.id} value={space.id}>
                      {space.name}
                    </MenuRadioItem>
                  ))}
                  {store.automationsSpaceEnabled ? (
                    <MenuRadioItem value={AUTOMATIONS_SPACE_ID}>{`Automations`}</MenuRadioItem>
                  ) : null}
                </MenuRadioGroup>
              </MenuGroup>
              <MenuSeparator />
            </>
          ) : null}
          <MenuGroup>
            <MenuGroupLabel>{`Spaces`}</MenuGroupLabel>
            <MenuItem onClick={() => void navigate({ to: "/settings/spaces" })}>
              <MenuItemLabel>Manage Spaces…</MenuItemLabel>
            </MenuItem>
            <MenuItem
              // While narrowed, the filter the sidebar lists is only part of the Space.
              disabled={savableScopeKeys.length === 0 || narrowedSpaceId !== null}
              onClick={() => setNaming(true)}
            >
              <MenuItemLabel>{`Save project filter as Space…`}</MenuItemLabel>
            </MenuItem>
            {!store.spaces.some((space) => space.rest) && (
              <MenuItem onClick={() => selectSpace(store.addUnspaced())}>
                <MenuItemLabel>Add Unspaced</MenuItemLabel>
              </MenuItem>
            )}
            {activeSpace !== null ? (
              <>
                <MenuItem onClick={() => store.moveSpace(activeSpace.id, -1)}>
                  <MenuItemLabel>{`Move ${activeSpace.name} left`}</MenuItemLabel>
                </MenuItem>
                <MenuItem onClick={() => void confirmRemoveSpace(activeSpace)}>
                  <MenuItemLabel>{`Delete ${activeSpace.name}`}</MenuItemLabel>
                </MenuItem>
              </>
            ) : null}
            {activeId === null && store.spaces.some((space) => !space.rest) ? (
              <MenuGroup>
                {store.spaces
                  .filter((space) => !space.rest)
                  .map((space) => (
                    <MenuItem
                      key={space.id}
                      onClick={() => store.updateSpaceKeys(space.id, savableScopeKeys)}
                    >
                      <MenuItemLabel>{`Save filter into ${space.name}`}</MenuItemLabel>
                    </MenuItem>
                  ))}
              </MenuGroup>
            ) : null}
            <MenuCheckboxItem
              checked={store.swipeEnabled}
              onCheckedChange={(checked) => store.setSwipeEnabled(checked === true)}
            >
              {`Swipe to switch Spaces`}
            </MenuCheckboxItem>
          </MenuGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}
