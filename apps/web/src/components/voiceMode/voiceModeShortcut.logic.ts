// Custom (tkstang/voice): voice mode's start chord. See fork/features/voice.md.
export const VOICE_MODE_SHORTCUT_LABEL = "⌘⇧Space";

export function isVoiceModeShortcut(event: KeyboardEvent, isMac: boolean): boolean {
  // An IME composition owns its keys (keyCode 229 covers browsers that report it before isComposing).
  if (event.isComposing || event.keyCode === 229) return false;
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && event.shiftKey && !event.altKey && event.code === "Space";
}
