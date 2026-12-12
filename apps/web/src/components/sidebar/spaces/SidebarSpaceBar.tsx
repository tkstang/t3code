/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization; translating would add keys to all 11 locale catalogs, a rebase conflict on every nightly */
import { useNavigate } from "@tanstack/react-router";
import { BotIcon, EllipsisIcon } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";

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
  const [naming, setNaming] = useState<{ rest: boolean } | null>(null);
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
    if (naming === null) return;
    const id = store.addSpace(draftName, props.projectScopeKeys, naming.rest);
    setNaming(null);
    setDraftName("");
    if (id !== null) selectSpace(id);
  };

  const pill = (id: string, label: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={activeId === id}
      onClick={() => selectSpace(id)}
      className={cn(
        "h-6 shrink-0 cursor-pointer rounded-md px-2 text-xs font-medium transition-colors",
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
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
        {pill(ALL_SPACE_ID, `All`)}
        {store.spaces.map((space) => pill(space.id, space.name))}
        {activeId === null ? (
          <span className="shrink-0 px-1 text-2xs text-sidebar-muted-foreground">{`Custom`}</span>
        ) : null}
        {activeSpaceIsEmpty ? (
          <span className="shrink-0 px-1 text-2xs text-sidebar-muted-foreground">{`No projects`}</span>
        ) : null}
        {naming !== null ? (
          <input
            autoFocus
            value={draftName}
            placeholder={naming.rest ? `Everything else` : `Space name`}
            aria-label={`New Space name`}
            onChange={(event) => setDraftName(event.currentTarget.value)}
            onBlur={commitName}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitName();
              if (event.key === "Escape") setNaming(null);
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
                {/* Pills that overflow the bar stay reachable here. */}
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
              onClick={() => setNaming({ rest: false })}
            >
              <MenuItemLabel>{`Save project filter as Space…`}</MenuItemLabel>
            </MenuItem>
            <MenuItem onClick={() => setNaming({ rest: true })}>
              <MenuItemLabel>{`Add "everything else" Space…`}</MenuItemLabel>
            </MenuItem>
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
