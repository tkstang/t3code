import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { resolveShortcutCommand } from "../../keybindings";
import { isEditableFocused } from "../../lib/editableFocus";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { isInsideKeybindingCapture, registerCommands } from "../../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { isHomeShortcut } from "./homePreferences";

// Dialogs, menus, listboxes, the command palette and route modals (Settings, Usage) keep their keys.
const KEY_OWNER_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="menu"], [role="listbox"], [data-command-palette]';
const OPEN_MODAL_SELECTOR = '[aria-modal="true"], dialog[open], [data-app-modal]';

function overlayOwnsKeys(event: KeyboardEvent): boolean {
  if (event.target instanceof Element && event.target.closest(KEY_OWNER_SELECTOR)) return true;
  return document.querySelector(OPEN_MODAL_SELECTOR) !== null;
}

/**
 * Opens Home on Mod+Shift+0 through the web shortcut dispatcher, as a bubble-phase scope: a
 * focused widget that consumes the key (the terminal, an editor) wins, and so does any user or
 * server keybinding on the chord. It stays client-side because keybinding commands are a contract
 * enum the official server validates, so a real `home.open` command would need a server change.
 */
export function HomeShortcut() {
  const navigate = useNavigate();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the Home shortcut scope with the dispatcher while mounted
  useEffect(() => {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    return registerCommands(
      {},
      {
        when: (event) =>
          !event.repeat &&
          !isInsideKeybindingCapture(event.target) &&
          !isTerminalFocused() &&
          !isPreviewFocused() &&
          !overlayOwnsKeys(event),
        onKeyDown: (event) => {
          if (!isHomeShortcut(event, isMac)) return false;
          const bound = resolveShortcutCommand(
            event,
            appAtomRegistry.get(primaryServerKeybindingsAtom),
            {
              readContext: () => ({
                terminalFocus: false,
                previewFocus: false,
                editableFocus: isEditableFocused(event.target),
                modelPickerOpen: isModelPickerOpen(),
              }),
            },
          );
          if (bound !== null) return false;
          event.preventDefault();
          void navigate({ to: "/home" });
        },
      },
    );
  }, [navigate]);
  return null;
}
