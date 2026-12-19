// Custom (tkstang/voice): Mod+Shift+Space starts or ends voice, and Esc ends it or cancels a
// read-back. Follows HomeShortcut. See fork/features/voice.md.
import { useEffect } from "react";

import { resolveShortcutCommand } from "../../keybindings";
import { isEditableFocused } from "../../lib/editableFocus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { isInsideKeybindingCapture, registerCommands } from "../../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { isVoiceModeShortcut } from "./voiceModeShortcut.logic";
import { voiceMode, voiceModeRunning } from "./voiceModeController";

const KEY_OWNER_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="menu"], [role="listbox"], [data-command-palette]';
const OPEN_MODAL_SELECTOR = '[aria-modal="true"], dialog[open], [data-app-modal]';

function overlayOwnsKeys(event: KeyboardEvent, view: Window): boolean {
  if (event.target instanceof Element && event.target.closest(KEY_OWNER_SELECTOR)) return true;
  return view.document.querySelector(OPEN_MODAL_SELECTOR) !== null;
}

function boundElsewhere(event: KeyboardEvent): boolean {
  return (
    resolveShortcutCommand(event, appAtomRegistry.get(primaryServerKeybindingsAtom), {
      readContext: () => ({
        terminalFocus: false,
        previewFocus: false,
        editableFocus: isEditableFocused(event.target),
        modelPickerOpen: isModelPickerOpen(),
      }),
    }) !== null
  );
}

export function VoiceModeShortcut() {
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the voice shortcut scope with the dispatcher while mounted
  useEffect(() => {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    return registerCommands(
      {},
      {
        view,
        when: (event) =>
          !event.repeat &&
          !isInsideKeybindingCapture(event.target) &&
          !isTerminalFocused() &&
          !isPreviewFocused() &&
          !overlayOwnsKeys(event, view),
        onKeyDown: (event) => {
          if (isVoiceModeShortcut(event, isMac)) {
            if (boundElsewhere(event)) return false;
            event.preventDefault();
            voiceMode.toggle();
            return;
          }
          if (event.key !== "Escape" || !voiceModeRunning() || boundElsewhere(event)) return false;
          event.preventDefault();
          voiceMode.stop("escape");
        },
      },
    );
  }, [view]);
  return null;
}
