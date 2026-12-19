// Custom (tkstang/voice): Mod+Shift+Space starts or ends voice, and Esc ends it or cancels a
// read-back. Follows HomeShortcut. See fork/features/voice.md.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { resolveShortcutCommand } from "../../keybindings";
import { isEditableFocused } from "../../lib/editableFocus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { revealThreadPopout } from "../../threadPopoutStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { isInsideKeybindingCapture, registerCommands } from "../../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { isVoiceModeShortcut } from "./voiceModeShortcut.logic";
import { voiceMode, voiceModeRunning } from "./voiceModeController";

const KEY_OWNER_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="menu"], [role="listbox"], [data-command-palette]';
const OPEN_MODAL_SELECTOR = '[aria-modal="true"], dialog[open], [data-app-modal]';
const OPEN_LIST_SELECTOR = '[role="menu"], [role="listbox"]';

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
  const navigate = useNavigate();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives the voice session the main window's router, so a thread it names opens there
  useEffect(() => {
    if (view !== window) return;
    return voiceMode.setNavigator((environmentId, threadId) => {
      const ref = scopeThreadRef(environmentId as EnvironmentId, threadId as ThreadId);
      if (revealThreadPopout(ref)) return;
      void navigate({ to: "/$environmentId/$threadId", params: ref });
    });
  }, [navigate, view]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the voice shortcut scope with the dispatcher while mounted
  useEffect(() => {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    const toggle = registerCommands(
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
          if (!isVoiceModeShortcut(event, isMac) || boundElsewhere(event)) return false;
          event.preventDefault();
          voiceMode.toggle();
        },
      },
    );
    // While voice runs, Esc is voice's (decision V3), ahead of upstream's Esc for `thread.stop`;
    // an open dialog, menu or list keeps it.
    const escape = registerCommands(
      {},
      {
        view,
        capture: true,
        when: (event) =>
          event.key === "Escape" &&
          voiceModeRunning() &&
          !event.isComposing &&
          !isInsideKeybindingCapture(event.target) &&
          !overlayOwnsKeys(event, view) &&
          view.document.querySelector(OPEN_LIST_SELECTOR) === null,
        onKeyDown: (event) => {
          event.preventDefault();
          event.stopPropagation();
          voiceMode.stop("escape");
        },
      },
    );
    return () => {
      toggle();
      escape();
    };
  }, [view]);
  return null;
}
