// Custom (tkstang/voice): Settings → Custom T3 → Voice mode.
import { createFileRoute } from "@tanstack/react-router";
import { VoiceModeSettingsPanel } from "../components/settings/VoiceModeSettingsPanel";

export const Route = createFileRoute("/_chat/settings/voice-mode")({
  component: VoiceModeSettingsPanel,
});
