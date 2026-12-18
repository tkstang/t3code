/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization; translating would add keys to all 11 locale catalogs, a rebase conflict on every nightly */
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { BotIcon, EllipsisIcon } from "lucide-react";
import { useEffect, useState, type MouseEvent, type RefObject } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { readLocalApi } from "~/localApi";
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
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { cn } from "~/lib/utils";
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
  isEmptySpaceScope,
  planSpaceSync,
  resolveActiveSpaceId,
  resolveHeldSelection,
  spaceSelectionKeys,
  stepSpace,
  type AutomationFilterMode,
} from "./sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import { useSpaceSwitchGestures } from "./useSpaceSwitchGestures";

/**
 * Personal customization: a row of Spaces over the project filter, plus the automation
 * thread filter. Selecting a Space writes the project scope through `onSetProjectScopeKeys`,
 * the same path the project filter menu uses, and records the selection, which holds until
 * the filter changes by other means.
 */
export function SidebarSpaceBar(props: {
  readonly scopeGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly projectScopeKeys: ReadonlyArray<string>;
  readonly onSetProjectScopeKeys: (keys: readonly string[]) => void;
  readonly gestureContainerRef: RefObject<HTMLElement | null>;
  readonly hiddenAutomationCount: number;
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
  const activeSpace = store.spaces.find((space) => space.id === activeId) ?? null;
  const held = resolveHeldSelection(store, persistedScopeKeys);
  const activeSpaceIsEmpty =
    held !== null && !held.space.groupIds?.length && isEmptySpaceScope(held.appliedKeys);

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
    if (id === ALL_SPACE_ID) {
      store.setSelection(null);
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
    swipeEnabled: store.swipeEnabled && store.spaces.length > 0,
    onStep: (direction) => {
      const next = stepSpace(store.spaces, activeId, direction);
      return next !== null && selectSpace(next);
    },
    onPick: (index) => {
      const id = index === 0 ? ALL_SPACE_ID : store.spaces[index - 1]?.id;
      return id !== undefined && selectSpace(id);
    },
  });

  const commitName = () => {
    if (!naming) return;
    const id = store.addSpace(draftName, props.projectScopeKeys);
    setNaming(false);
    setDraftName("");
    if (id !== null) selectSpace(id);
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
    if (action === "rename") setRename({ id, name: current.name });
    if (action === "left" || action === "right") store.moveSpace(id, action === "left" ? -1 : 1);
  };

  const pill = (id: string, label: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={activeId === id}
      onClick={() => selectSpace(id)}
      onContextMenu={(event) => void openSpaceMenu(event, id)}
      onKeyDown={openContextMenuFromKeyboard}
      className={cn(
        "h-6 max-w-full shrink-0 cursor-pointer truncate rounded-md px-2 text-xs font-medium transition-colors",
        activeId === id
          ? "bg-sidebar-row-active text-sidebar-foreground"
          : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="flex items-center gap-1 px-1 pt-1" data-custom="sidebar-space-bar">
      <div className="flex max-h-20 min-w-0 flex-1 flex-wrap items-center gap-0.5 overflow-x-hidden overflow-y-auto">
        {pill(ALL_SPACE_ID, `All`)}
        {store.spaces.map((space) => pill(space.id, space.name))}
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
      {store.automationFilter !== "show" ? (
        <button
          type="button"
          onClick={() =>
            store.setAutomationFilter(store.automationFilter === "only" ? "hide" : "only")
          }
          aria-pressed={store.automationFilter === "only"}
          aria-label={
            store.automationFilter === "only"
              ? `Showing automation threads only`
              : `Automation threads hidden; click to view them`
          }
          className={cn(
            "flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-2xs",
            store.automationFilter === "only"
              ? "bg-sidebar-row-active text-sidebar-foreground"
              : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover",
          )}
        >
          <BotIcon className="size-3" />
          {store.automationFilter === "hide" && props.hiddenAutomationCount > 0
            ? props.hiddenAutomationCount
            : null}
        </button>
      ) : null}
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
          {store.spaces.length > 0 ? (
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
              disabled={props.projectScopeKeys.length === 0}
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
                <MenuItem onClick={() => store.removeSpace(activeSpace.id)}>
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
                      onClick={() => store.updateSpaceKeys(space.id, props.projectScopeKeys)}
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
          <MenuSeparator />
          <MenuGroup>
            <MenuGroupLabel>{`Automation threads`}</MenuGroupLabel>
            <MenuRadioGroup
              value={store.automationFilter}
              onValueChange={(value) => store.setAutomationFilter(value as AutomationFilterMode)}
            >
              <MenuRadioItem value="show">{`Show in the list`}</MenuRadioItem>
              <MenuRadioItem value="hide">{`Hide unless they need me`}</MenuRadioItem>
              <MenuRadioItem value="only">{`Show only automations`}</MenuRadioItem>
            </MenuRadioGroup>
            <MenuCheckboxItem
              checked={store.hideAgentLaunched}
              onCheckedChange={(checked) => store.setHideAgentLaunched(checked === true)}
            >
              {`Count agent-launched threads`}
            </MenuCheckboxItem>
          </MenuGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}
