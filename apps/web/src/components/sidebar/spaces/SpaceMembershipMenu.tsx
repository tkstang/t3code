/* oxlint-disable t3code/no-untranslated-copy -- English-only fork */
import type { ContextMenuItem } from "@t3tools/contracts";
import { LayersIcon } from "lucide-react";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../ui/menu";
import { Button } from "../../ui/button";
import { spaceListsThread } from "./sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";

type Member = { field: "groupIds" | "projectKeys"; memberKey: string; name: string };

function createWithMember({ field, memberKey, name }: Member) {
  const store = useSidebarSpacesStore.getState();
  const names = new Set(store.spaces.map((s) => s.name));
  let label = name;
  for (let n = 2; names.has(label); n++) label = `${name} ${n}`;
  store.addSpace(
    label,
    field === "projectKeys" ? [memberKey] : [],
    field === "groupIds" ? [memberKey] : [],
  );
}

function MembershipItems(props: Member) {
  const spaces = useSidebarSpacesStore((state) => state.spaces).filter((s) => !s.rest);
  return (
    <>
      {spaces.map((space) => (
        <MenuCheckboxItem
          key={space.id}
          checked={space[props.field]?.includes(props.memberKey) ?? false}
          onCheckedChange={() =>
            useSidebarSpacesStore.getState().toggleMember(space.id, props.field, props.memberKey)
          }
        >
          {space.name}
        </MenuCheckboxItem>
      ))}
      {spaces.length > 0 && <MenuSeparator />}
      <MenuItem onClick={() => createWithMember(props)}>
        New Space from {props.field === "groupIds" ? "group" : "project"}
      </MenuItem>
    </>
  );
}

export function GroupSpaceMenu({ id, name }: { id: string; name: string }) {
  return (
    <MenuSub>
      <MenuSubTrigger>
        <LayersIcon />
        Add to Space
      </MenuSubTrigger>
      <MenuSubPopup>
        <MembershipItems field="groupIds" memberKey={id} name={name} />
      </MenuSubPopup>
    </MenuSub>
  );
}

export function ProjectSpaceMenu({
  projectKey,
  displayName,
}: {
  projectKey: string;
  displayName: string;
}) {
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" size="sm" />}>Add to Space</MenuTrigger>
      <MenuPopup align="end">
        <MembershipItems field="projectKeys" memberKey={projectKey} name={displayName} />
      </MenuPopup>
    </Menu>
  );
}

export function projectSpaceActions(project: { projectKey: string; displayName: string }) {
  const spaces = useSidebarSpacesStore.getState().spaces.filter((s) => !s.rest);
  return {
    item: {
      id: "spaces",
      label: "Add to Space",
      children: [
        ...spaces.map((space) => ({
          id: `space:${space.id}`,
          label: space.name,
          checked: space.projectKeys.includes(project.projectKey),
        })),
        { id: "new-space", label: "New Space from project", separatorBefore: spaces.length > 0 },
      ],
    },
    handle(id: string | null) {
      if (id === "new-space")
        createWithMember({
          field: "projectKeys",
          memberKey: project.projectKey,
          name: project.displayName,
        });
      else if (id?.startsWith("space:"))
        useSidebarSpacesStore
          .getState()
          .toggleMember(id.slice(6), "projectKeys", project.projectKey);
      else return false;
      return true;
    },
  };
}

type ThreadSpaceMenuId = "spaces" | `thread-space:${string}`;

/**
 * Custom (tkstang/space-threads): the thread row's Add to Space submenu, one checkbox per Space
 * that lists the thread directly. Null without a Space to add to; Unspaced is computed, never listed.
 */
export function threadSpaceActions(threadKey: string) {
  const spaces = useSidebarSpacesStore.getState().spaces.filter((s) => !s.rest);
  const item: ContextMenuItem<ThreadSpaceMenuId> | null =
    spaces.length === 0
      ? null
      : {
          id: "spaces",
          label: "Add to Space",
          children: spaces.map((space) => ({
            id: `thread-space:${space.id}` as const,
            label: space.name,
            checked: spaceListsThread(space, threadKey),
          })),
        };
  return {
    item,
    handle(id: string | null): id is ThreadSpaceMenuId {
      if (!id?.startsWith("thread-space:")) return false;
      useSidebarSpacesStore
        .getState()
        .toggleMember(id.slice("thread-space:".length), "threadKeys", threadKey);
      return true;
    },
  };
}
