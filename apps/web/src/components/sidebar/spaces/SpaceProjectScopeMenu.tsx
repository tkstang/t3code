/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization; translating would add keys to all 11 locale catalogs, a rebase conflict on every nightly */
import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import {
  CheckIcon,
  FolderPlusIcon,
  GroupIcon,
  LayersIcon,
  PlusIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";

import { useOrderWhileOpen } from "~/hooks/useOrderWhileOpen";
import { useProjectPin } from "~/hooks/useProjectGroupUpdate";
import { shortcutLabelForCommand } from "~/keybindings";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { textDirection } from "~/textDirection";
import { useUiStateStore } from "~/uiStateStore";
import { ProjectRowActions } from "../../ProjectComboboxRow";
import { ProjectEnvironmentBadge } from "../../ProjectEnvironmentBadge";
import { ProjectFavicon } from "../../ProjectFavicon";
import { isProjectPinShortcut, ProjectPinButton } from "../../ProjectPinButton";
import { Button } from "../../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../../ui/combobox";
import { TooltipScrollDismissArea } from "../../ui/tooltip";
import { ADD_PROJECT_SCOPE_ITEM_VALUE } from "../../Sidebar.logic";
import { SidebarEnvironmentFilter } from "../SidebarEnvironmentFilter";
import { SidebarHeaderIconButton } from "../SidebarThreadHeader";
import {
  SidebarProjectScopeMenu,
  type SidebarProjectScopeMenuProps,
} from "../SidebarProjectScopeMenu";
import type { SidebarSpace } from "./sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import {
  buildSpaceScopeMenu,
  nextSpaceNarrowing,
  parseSpaceScopeItemValue,
  resolveSpaceNarrowing,
  resolveSplitScopeSpace,
  SPACE_SCOPE_ALL_ITEM,
  type SpaceScopeChoice,
  type SpaceScopeItem,
} from "./spaceNarrowing.logic";

type Props = SidebarProjectScopeMenuProps & {
  /** Groups of loaded threads (`useSpaceGroupChoices`), which a Space can list or add. */
  readonly groupChoices: ReadonlyArray<SpaceScopeChoice>;
};

/**
 * The header project dropdown. Inside a held user Space it is split: "In <Space>" filters within
 * the Space and edits its membership, "Add to <Space>" adds to it. Everywhere else (All, Unspaced,
 * Automations, a Custom filter) it is upstream's project filter, unchanged.
 */
export function SpaceProjectScopeMenu({ groupChoices, ...props }: Props) {
  const persistedScopeKeys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  const selection = useSidebarSpacesStore((state) => state.selection);
  const space = resolveSplitScopeSpace({ spaces, selection }, persistedScopeKeys);
  if (space === null) return <SidebarProjectScopeMenu {...props} />;
  return (
    <SpaceSplitScopeMenu
      // A new Space starts with a closed menu and a clean search.
      key={space.id}
      {...props}
      space={space}
      groupChoices={groupChoices}
      persistedScopeKeys={persistedScopeKeys}
    />
  );
}

function MarkedIcon(props: { readonly marked: boolean; readonly children: ReactNode }) {
  return (
    <span className="relative flex shrink-0">
      {props.children}
      {props.marked ? (
        <span className="pointer-events-none absolute -right-1 -bottom-1 grid size-3 place-items-center rounded-full bg-primary ring-2 ring-popover">
          <CheckIcon className="size-2 text-primary-foreground" strokeWidth={4} aria-hidden />
        </span>
      ) : null}
    </span>
  );
}

const SECTION_LABEL_CLASS = "px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground";

// A type, not an interface: Base UI's item groups need an index signature.
type Section = {
  readonly value: "all" | "in" | "add";
  readonly label: string | null;
  readonly items: ReadonlyArray<string>;
};

function SpaceSplitScopeMenu({
  space,
  groupChoices,
  persistedScopeKeys,
  scopeGroups,
  showProjectEnvironments,
  primaryEnvironmentId,
  environmentMachineById,
  environments,
  excludedEnvironmentIds,
  onChangeEnvironmentFilter,
  keybindings,
  onSetProjectScopeKeys,
  onProjectMenu,
  onOpenProjectSettings,
  onOpenAddProject,
}: Props & {
  readonly space: SidebarSpace;
  readonly persistedScopeKeys: ReadonlyArray<string>;
}) {
  const storedNarrowing = useSidebarSpacesStore((state) => state.narrowing);
  const narrowing = resolveSpaceNarrowing(space, storedNarrowing);
  const [open, setOpen] = useState(false);
  const [popupMounted, setPopupMounted] = useState(false);
  const [query, setQuery] = useState("");
  const hasPopupContent = open || popupMounted;
  const baseFilter = ComboboxPrimitive.useFilter();
  const { canPinProjectGroup, toggleProjectGroupPin } = useProjectPin();
  const highlightedRef = useRef<string | null>(null);
  // Safari may click after Ctrl+click opens settings; suppress that pick until the menu reopens.
  const suppressNextPickRef = useRef(false);

  // Pinning from a row keeps rows in place while the menu is open, as upstream's menu does.
  const orderedGroups = useOrderWhileOpen(
    scopeGroups,
    (project) => project.projectKey,
    hasPopupContent,
  );
  const projectByKey = new Map(scopeGroups.map((project) => [project.projectKey, project]));
  const groupNames = new Map(groupChoices.map((choice) => [choice.key, choice.label]));
  const model = buildSpaceScopeMenu({
    space,
    projects: orderedGroups.map((project) => ({
      key: project.projectKey,
      label: project.displayName,
    })),
    groups: groupChoices,
    query: hasPopupContent ? query.normalize("NFC") : "",
    matches: (label, text) => baseFilter.contains(label.normalize("NFC"), text),
    hideUnavailable: excludedEnvironmentIds.size > 0,
  });
  const allLabel = `All of ${space.name}`;
  const labelOf = (value: string) =>
    value === SPACE_SCOPE_ALL_ITEM
      ? allLabel
      : value === ADD_PROJECT_SCOPE_ITEM_VALUE
        ? "Add project"
        : model.labelOf(value);
  const sections: Section[] = [
    ...(model.showAll
      ? [
          {
            value: "all" as const,
            label: null,
            // Upstream's "Add project" row first, as in its menu.
            items: [ADD_PROJECT_SCOPE_ITEM_VALUE, SPACE_SCOPE_ALL_ITEM],
          },
        ]
      : []),
    ...(model.inItems.length > 0
      ? [{ value: "in" as const, label: `In ${space.name}`, items: model.inItems }]
      : []),
    ...(model.addItems.length > 0
      ? [{ value: "add" as const, label: `Add to ${space.name}`, items: model.addItems }]
      : []),
  ];

  const pinShortcutLabel = hasPopupContent
    ? shortcutLabelForCommand(keybindings, "thread.pin")
    : null;
  const removeLabel = `Remove from ${space.name}`;

  const setOpenState = (next: boolean) => {
    setOpen(next);
    setQuery("");
  };

  // Rewrites the stored keys unchanged: the store ignores the write, and the sidebar clears its
  // selection and scrolls to the top as it does for any scope change.
  const scopeChanged = () => onSetProjectScopeKeys(persistedScopeKeys);

  const narrow = (item: SpaceScopeItem, mode: "only" | "toggle") => {
    const store = useSidebarSpacesStore.getState();
    store.setNarrowing(nextSpaceNarrowing(space, store.narrowing, item.field, item.key, mode));
    scopeChanged();
  };
  const toggleMembership = (item: SpaceScopeItem) => {
    // The row moves to the other section, so a repeated key press must not act on it again.
    highlightedRef.current = null;
    useSidebarSpacesStore.getState().toggleMember(space.id, item.field, item.key);
  };

  const handleProjectMenu = (
    event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLInputElement>,
    project: SidebarProjectSnapshot,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    suppressNextPickRef.current = true;
    highlightedRef.current = null;
    setOpenState(false);
    if (event.type === "click") return onOpenProjectSettings(project);
    const rect = event.currentTarget.getBoundingClientRect();
    if ("clientX" in event) onProjectMenu(project, { x: event.clientX, y: event.clientY }, "mouse");
    else onProjectMenu(project, { x: rect.left, y: rect.bottom }, "keyboard");
  };

  const narrowedIcons = [
    ...(narrowing?.projectKeys ?? []).map((key) => {
      const project = projectByKey.get(key);
      return {
        key,
        label: project?.displayName ?? key,
        icon: project ? (
          <ProjectFavicon
            project={project}
            fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
            className="size-3.5"
          />
        ) : (
          <LayersIcon className="size-3.5" />
        ),
      };
    }),
    ...(narrowing?.groupIds ?? []).map((id) => ({
      key: `group:${id}`,
      label: groupNames.get(id) ?? id,
      icon: <GroupIcon className="size-3.5" />,
    })),
  ];
  // The environment filter, as upstream's project menu shows it.
  const selectedEnvironments = environments.filter(
    (environment) => !excludedEnvironmentIds.has(environment.environmentId),
  );
  const environmentsFiltered = selectedEnvironments.length < environments.length;
  const showEnvironmentFilter = environments.length > 1 || environmentsFiltered;
  const environmentLabel = !environmentsFiltered
    ? "All environments"
    : selectedEnvironments.length === 0
      ? "No environments"
      : selectedEnvironments.length === 1
        ? selectedEnvironments[0]!.label
        : `${selectedEnvironments.length} environments`;
  const scopeLabel =
    narrowing === null
      ? `Space: ${space.name}`
      : `${space.name}: ${narrowedIcons.map((entry) => entry.label).join(", ")}`;
  const triggerLabel = environmentsFiltered ? `${scopeLabel} · ${environmentLabel}` : scopeLabel;

  const renderRow = (value: string) => {
    const label = labelOf(value);
    if (value === ADD_PROJECT_SCOPE_ITEM_VALUE) {
      return (
        <ComboboxItem key={value} value={value} hideIndicator>
          <FolderPlusIcon className="size-4 shrink-0" />
          <span className="min-w-0 truncate text-sm">{label}</span>
          <span className="ml-auto size-7 shrink-0 sm:size-6" />
        </ComboboxItem>
      );
    }
    if (value === SPACE_SCOPE_ALL_ITEM) {
      return (
        <ComboboxItem
          key={value}
          value={value}
          hideIndicator
          selectedFill={false}
          aria-selected={narrowing === null}
        >
          <MarkedIcon marked={narrowing === null}>
            <LayersIcon className="size-4 shrink-0" />
          </MarkedIcon>
          <span className="min-w-0 truncate text-sm">{label}</span>
          <span className="ml-auto size-7 shrink-0 sm:size-6" />
        </ComboboxItem>
      );
    }
    const item = parseSpaceScopeItemValue(value);
    if (item === null) return null;
    const isIn = item.section === "in";
    const project = item.field === "projectKeys" ? (projectByKey.get(item.key) ?? null) : null;
    const marked =
      isIn &&
      narrowing !== null &&
      (item.field === "projectKeys" ? narrowing.projectKeys : narrowing.groupIds).includes(
        item.key,
      );
    const icon =
      item.field === "groupIds" ? (
        <GroupIcon className="size-4 shrink-0" />
      ) : project ? (
        <ProjectFavicon
          project={project}
          fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
          className="size-4 shrink-0"
          defer
        />
      ) : (
        <LayersIcon className="size-4 shrink-0" />
      );
    const remove = isIn ? (
      <Button
        size="icon-xs"
        variant="ghost-muted"
        tabIndex={-1}
        aria-label={removeLabel}
        title={`${removeLabel} (Mod+Backspace)`}
        className="pointer-fine:invisible pointer-fine:in-data-highlighted:visible"
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.preventDefault()}
        // Base UI items commit on mouseup once the popup has been open briefly.
        onMouseUp={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          toggleMembership(item);
        }}
      >
        <XIcon className="size-3.5" />
      </Button>
    ) : (
      <PlusIcon
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground pointer-fine:invisible pointer-fine:in-data-highlighted:visible"
      />
    );
    return (
      <ComboboxItem
        key={value}
        value={value}
        hideIndicator
        selectedFill={false}
        aria-selected={isIn ? marked : undefined}
        // The labelled × would otherwise join the row's name.
        aria-label={isIn ? label : undefined}
        onContextMenu={(event) => {
          if (project) handleProjectMenu(event, project);
        }}
      >
        <MarkedIcon marked={marked}>{icon}</MarkedIcon>
        <span className="min-w-0 truncate text-sm" dir={project ? textDirection(label) : undefined}>
          {label}
        </span>
        {project && showProjectEnvironments ? (
          <ProjectEnvironmentBadge
            group={project}
            primaryEnvironmentId={primaryEnvironmentId}
            machineByEnvironmentId={environmentMachineById}
          />
        ) : null}
        <span className="ml-auto flex shrink-0 items-center">
          {remove}
          {project ? (
            <ProjectRowActions
              pin={
                canPinProjectGroup(project) ? (
                  <ProjectPinButton
                    name={project.displayName}
                    pinned={project.pinned}
                    shortcutLabel={pinShortcutLabel}
                    onToggle={() => toggleProjectGroupPin(project)}
                  />
                ) : null
              }
              settings={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  tabIndex={-1}
                  aria-hidden="true"
                  title={`Project settings for ${project.displayName}`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => handleProjectMenu(event, project)}
                >
                  <SettingsIcon className="size-3.5" />
                </Button>
              }
            />
          ) : (
            <span className="size-7 shrink-0 sm:size-6" />
          )}
        </span>
      </ComboboxItem>
    );
  };

  return (
    <Combobox<string>
      items={sections}
      filteredItems={sections}
      autoHighlight
      itemToStringLabel={labelOf}
      open={open}
      onOpenChange={(next, eventDetails) => {
        if (eventDetails.isCanceled) return;
        if (next) {
          suppressNextPickRef.current = false;
          setPopupMounted(true);
        } else highlightedRef.current = null;
        setOpenState(next);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) setPopupMounted(false);
      }}
      onItemHighlighted={(value) => {
        highlightedRef.current = typeof value === "string" ? value : null;
      }}
      value={null}
      onValueChange={(value, eventDetails) => {
        if (suppressNextPickRef.current) {
          suppressNextPickRef.current = false;
          return;
        }
        if (typeof value !== "string") return;
        if (value === ADD_PROJECT_SCOPE_ITEM_VALUE) {
          setOpenState(false);
          onOpenAddProject();
          return;
        }
        if (value === SPACE_SCOPE_ALL_ITEM) {
          useSidebarSpacesStore.getState().setNarrowing(null);
          scopeChanged();
          return;
        }
        const item = parseSpaceScopeItemValue(value);
        if (item === null) return;
        if (item.section === "add") {
          // Canceling keeps the menu open and the query live, so several can be added in a row.
          eventDetails.cancel();
          toggleMembership(item);
          return;
        }
        if (eventDetails.event instanceof MouseEvent && eventDetails.event.shiftKey) {
          eventDetails.cancel();
          narrow(item, "toggle");
          return;
        }
        narrow(item, "only");
      }}
    >
      <ComboboxTrigger render={<SidebarHeaderIconButton label={triggerLabel} />}>
        {narrowedIcons.length > 1 ? (
          <span className="flex shrink-0">
            {narrowedIcons.slice(0, 2).map((entry, index) => (
              <span
                key={entry.key}
                className={
                  index === 0 ? "flex" : "-ml-1 flex rounded-[25%] bg-sidebar ring-2 ring-sidebar"
                }
              >
                {entry.icon}
              </span>
            ))}
          </span>
        ) : narrowedIcons[0] ? (
          <span className="flex shrink-0 [&_svg]:size-4 [&>*]:size-4">{narrowedIcons[0].icon}</span>
        ) : (
          <LayersIcon className="size-4" />
        )}
        {environmentsFiltered ? (
          <span
            aria-hidden
            className="absolute top-1 right-1 size-1.5 rounded-full bg-warning ring-2 ring-sidebar"
          />
        ) : null}
      </ComboboxTrigger>
      <ComboboxPopup
        maxHeight={showEnvironmentFilter ? "available" : "default"}
        aria-label="Projects and groups"
        align="start"
        collisionAvoidance={{ side: "flip", align: "shift" }}
        className="w-[min(18rem,var(--available-width))] overflow-hidden"
        finalFocus={(closeType) => closeType === "keyboard"}
        render={<TooltipScrollDismissArea holdPositionOnExit />}
      >
        <ComboboxSearchInput
          aria-label="Search projects and groups"
          placeholder="Search projects and groups…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) {
              return;
            }
            const value = highlightedRef.current;
            const item = value === null ? null : parseSpaceScopeItemValue(value);
            const project =
              item?.field === "projectKeys" ? (projectByKey.get(item.key) ?? null) : null;
            // The thread pin shortcut pins the highlighted project here, as upstream's menu does.
            if (
              project &&
              canPinProjectGroup(project) &&
              isProjectPinShortcut(event, keybindings)
            ) {
              event.preventDefault();
              event.stopPropagation();
              toggleProjectGroupPin(project);
              return;
            }
            // Mod+Backspace is the × for the highlighted "In" row, unless it would edit the query.
            if (
              item?.section === "in" &&
              query === "" &&
              event.key === "Backspace" &&
              (event.metaKey || event.ctrlKey) &&
              !event.altKey &&
              !event.shiftKey
            ) {
              event.preventDefault();
              toggleMembership(item);
              return;
            }
            if (event.ctrlKey || event.altKey || event.metaKey) return;
            if (event.shiftKey && event.key === "Enter") {
              if (item?.section !== "in") return;
              event.preventDefault();
              narrow(item, "toggle");
              return;
            }
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            if (project) handleProjectMenu(event, project);
          }}
        />
        <ComboboxEmpty>No matching projects or groups.</ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-80" aria-multiselectable>
          {(section: Section) => (
            <ComboboxPrimitive.Group key={section.value} items={section.items}>
              {section.label ? (
                <ComboboxPrimitive.GroupLabel className={SECTION_LABEL_CLASS}>
                  {section.label}
                </ComboboxPrimitive.GroupLabel>
              ) : null}
              <ComboboxPrimitive.Collection>
                {(value: string) => renderRow(value)}
              </ComboboxPrimitive.Collection>
            </ComboboxPrimitive.Group>
          )}
        </ComboboxList>
        {showEnvironmentFilter ? (
          <SidebarEnvironmentFilter
            label={environmentLabel}
            selectedCount={selectedEnvironments.length}
            environments={environments}
            excludedEnvironmentIds={excludedEnvironmentIds}
            machineByEnvironmentId={environmentMachineById}
            primaryEnvironmentId={primaryEnvironmentId}
            onChange={onChangeEnvironmentFilter}
          />
        ) : null}
      </ComboboxPopup>
    </Combobox>
  );
}
