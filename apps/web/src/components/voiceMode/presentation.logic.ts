/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
// Custom (tkstang/voice): ported from Switchboard src/core/voice/presentation.ts at 782442c.
import type { HandleTable } from "./handles.logic";
import { redact } from "./redact.logic";

/** Display fields only. Never forwards a tool's raw arguments or result. */
export interface VoiceToolLine {
  readonly id: number;
  readonly text: string;
  readonly running: boolean;
}

const NAMES = new Set([
  "get_attention",
  "find_threads",
  "get_thread_status",
  "get_activity",
  "focus_thread",
  "propose_action",
  "cancel_last_action",
]);
export function toolLabel(name: string): string {
  return NAMES.has(name) ? name : "Voice tool";
}
function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** Only the read tools' existing safe projection fields enter the panel. */
export function toolPresentation(
  name: string,
  value: unknown,
  handles: HandleTable,
): {
  readonly text: string;
  readonly selectedKey?: string;
  readonly coverage?: { readonly title: string; readonly sentence: string };
} {
  const result = record(value);
  const label = toolLabel(name);
  if ("error" in result) return { text: `${label} · not completed` };
  let detail = "done";
  let selectedKey: string | undefined;
  if (name === "get_attention") {
    const counts = record(result.counts);
    if (typeof counts.needsYou === "number" && typeof counts.working === "number")
      detail = `${counts.needsYou} need you, ${counts.working} working`;
  } else if (name === "find_threads" && Array.isArray(result.candidates)) {
    detail = `${result.candidates.length} matches${result.ambiguous === true ? ", asking which" : ""}`;
    if (result.candidates.length === 1 && result.ambiguous !== true) {
      const thread = record(result.candidates[0]);
      if (typeof thread.handle === "string") selectedKey = handles.itemKey(thread.handle);
    }
  } else if (name === "get_thread_status") {
    const thread = record(result.thread);
    if (typeof thread.title === "string") detail = redact(thread.title, 200);
    if (typeof thread.handle === "string") selectedKey = handles.itemKey(thread.handle);
  } else if (name === "get_activity" && Array.isArray(result.threads)) {
    const window = record(result.window);
    detail = `${typeof window.words === "string" ? `${redact(window.words, 200)} · ` : ""}${result.threads.length} threads`;
  } else if (name === "focus_thread") {
    const thread = record(result.focused);
    if (typeof thread.title === "string") detail = `about ${redact(thread.title, 200)}`;
    if (typeof thread.handle === "string") selectedKey = handles.itemKey(thread.handle);
  } else if (name === "propose_action") {
    detail = "read-back prepared · nothing queued";
  }
  const coverage =
    (name === "get_activity" || name === "get_attention") &&
    result.coverage !== "full" &&
    typeof result.coverageSentence === "string"
      ? {
          title: name === "get_activity" ? "Recap is partial" : "Coverage is partial",
          sentence: redact(result.coverageSentence, 12000),
        }
      : undefined;
  return {
    text: `${label} · ${detail}`,
    ...(selectedKey === undefined ? {} : { selectedKey }),
    ...(coverage === undefined ? {} : { coverage }),
  };
}
