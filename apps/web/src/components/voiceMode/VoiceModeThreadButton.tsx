/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
// Custom (tkstang/voice): talk about this thread, beside the composer's dictation mic (decision V7).
// See fork/features/voice.md.
import { AudioWaveformIcon } from "lucide-react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useVoiceMode, voiceActive, voiceMode, voiceModeRunning } from "./voiceModeController";
import { threadItemKey } from "./voiceReads.logic";

export function VoiceModeThreadButton(props: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
}) {
  const { state, about } = useVoiceMode();
  const here =
    (voiceActive(state) || state.state === "connecting") &&
    about?.key === threadItemKey(props.environmentId, props.threadId);
  const label = here ? "End voice about this thread" : "Talk about this thread";
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant={here ? "secondary" : "ghost"}
          aria-label={label}
          aria-pressed={here}
          className="shrink-0"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            if (here) voiceMode.stop("button");
            else if (!voiceModeRunning())
              voiceMode.start({
                environmentId: props.environmentId,
                threadId: props.threadId,
                title: props.title,
              });
          }}
        >
          <AudioWaveformIcon />
        </Button>
      }
      label={voiceModeRunning() && !here ? "A voice session is already running" : label}
    />
  );
}
