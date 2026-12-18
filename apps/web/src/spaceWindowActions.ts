/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
// Custom (tkstang/space-window): opening a Space window from the UI.
import { toastManager } from "./components/ui/toast";
import { openSpaceWindow } from "./spaceWindowStore";

/** Opens the Space in its own window, or raises it. A failure says so. */
export function openSpaceInWindow(spaceId: string): void {
  const reportFailure = (error?: unknown) => {
    toastManager.add({
      type: "error",
      title: "Could not open the Space window",
      ...(error instanceof Error ? { description: error.message } : {}),
    });
  };
  void openSpaceWindow(spaceId, () => import("./components/threadPopoutChat")).then((opened) => {
    if (!opened) reportFailure();
  }, reportFailure);
}
