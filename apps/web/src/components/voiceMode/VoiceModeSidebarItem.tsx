/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
// Custom (tkstang/voice): the waveform button beside Home in the sidebar footer. See
// fork/features/voice.md.
import { AudioWaveformIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { useVoiceMode, voiceActive, voiceMode } from "./voiceModeController";
import { VOICE_MODE_SHORTCUT_LABEL } from "./voiceModeShortcut.logic";

export function VoiceModeSidebarItem() {
  const { state } = useVoiceMode();
  const live = voiceActive(state);
  const connecting = state.state === "connecting";
  const label = `${live || connecting ? "End voice" : "Voice"} · ${VOICE_MODE_SHORTCUT_LABEL}`;
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={live || connecting ? "End voice" : "Start voice"}
            aria-pressed={live || connecting}
            data-voice-mode-button=""
            isActive={live}
            onClick={voiceMode.toggle}
            size="icon"
          >
            <AudioWaveformIcon />
            {live || connecting ? (
              <span
                aria-hidden
                className={cn(
                  "absolute right-1 top-1 size-2 rounded-full ring-2 ring-sidebar",
                  connecting ? "bg-info" : state.muted ? "bg-muted-foreground" : "bg-success",
                )}
              />
            ) : null}
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}
