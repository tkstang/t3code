/* oxlint-disable t3code/no-untranslated-copy -- English-only fork */
import type { ContextMenuItem } from "@t3tools/contracts";

import { toastManager } from "../../ui/toast";
import { escapeRegExp } from "./sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";

/**
 * Custom (tkstang/sidebar-attention): the sidebar's right-click Hide items. Each returns its
 * menu items and a handler that reports whether it took the clicked id.
 */
function showHiddenToast(title: string, description: string, undo: () => void) {
  const id = toastManager.add({
    type: "success",
    title,
    description,
    actionProps: {
      children: "Undo",
      onClick: () => {
        undo();
        toastManager.close(id);
      },
    },
  });
}

type HideThreadId = "hide-thread" | "unhide-thread";

export function threadHideActions(thread: { readonly key: string; readonly title: string }) {
  const hidden = useSidebarSpacesStore.getState().hiddenThreadKeys.includes(thread.key);
  const item: ContextMenuItem<HideThreadId> = hidden
    ? { id: "unhide-thread", label: "Unhide thread" }
    : { id: "hide-thread", label: "Hide thread" };
  return {
    item,
    handle(id: string | null): id is HideThreadId {
      const { setThreadHidden } = useSidebarSpacesStore.getState();
      if (id === "hide-thread") {
        setThreadHidden(thread.key, true);
        showHiddenToast("Thread hidden", thread.title, () => setThreadHidden(thread.key, false));
        return true;
      }
      if (id === "unhide-thread") {
        setThreadHidden(thread.key, false);
        return true;
      }
      return false;
    },
  };
}

export function projectHideActions(
  group: {
    readonly displayName: string;
    readonly memberProjectRefs: ReadonlyArray<{
      readonly environmentId: string;
      readonly projectId: string;
    }>;
  },
  /** Opens Settings → Spaces on the rule just made. */
  openRule: () => void,
) {
  const keys = group.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`);
  const hidden = useSidebarSpacesStore
    .getState()
    .hiddenProjectKeys.some((key) => keys.includes(key));
  return {
    items: [
      hidden
        ? { id: "unhide-project", label: "Unhide project" }
        : { id: "hide-project", label: "Hide project" },
      { id: "hide-projects-like", label: "Hide projects like this…" },
    ],
    handle(id: string | null) {
      const store = useSidebarSpacesStore.getState();
      if (id === "hide-project") {
        store.setProjectsHidden(keys, true);
        showHiddenToast("Project hidden", group.displayName, () =>
          useSidebarSpacesStore.getState().setProjectsHidden(keys, false),
        );
      } else if (id === "unhide-project") {
        store.setProjectsHidden(keys, false);
      } else if (id === "hide-projects-like") {
        const ruleId = store.addHiddenRule({
          target: "project",
          pattern: `^${escapeRegExp(group.displayName)}`,
          action: "hide",
        });
        store.setFocusedRuleId(ruleId);
        openRule();
      } else return false;
      return true;
    },
  };
}
