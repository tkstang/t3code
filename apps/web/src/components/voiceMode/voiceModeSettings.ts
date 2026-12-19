// Custom (tkstang/voice): voice mode's settings, in this browser's storage only. See fork/features/voice.md.
import { useSyncExternalStore } from "react";

// One fork-owned key. The token is never written anywhere else, logged or shown after entry, so
// this module reads storage itself instead of the shared helpers, which log decode failures.
const STORAGE_KEY = "t3code:custom:voice-mode:v1";

export const DEFAULT_VOICE_SKILLS: readonly string[] = ["debrief", "next-steps"];

export interface VoiceModeSettings {
  readonly endpoint: string;
  readonly token: string;
  /** Skills voice may launch by name (decision V4). */
  readonly skills: readonly string[];
}

const EMPTY: VoiceModeSettings = { endpoint: "", token: "", skills: DEFAULT_VOICE_SKILLS };
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached: VoiceModeSettings = EMPTY;

function parse(raw: string | null): VoiceModeSettings {
  if (raw === null) return EMPTY;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return EMPTY;
    const record = value as Record<string, unknown>;
    return {
      endpoint: typeof record.endpoint === "string" ? record.endpoint : "",
      token: typeof record.token === "string" ? record.token : "",
      skills: Array.isArray(record.skills)
        ? record.skills.filter((skill): skill is string => typeof skill === "string")
        : DEFAULT_VOICE_SKILLS,
    };
  } catch {
    return EMPTY;
  }
}

export function readVoiceModeSettings(): VoiceModeSettings {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }
  return cached;
}

export function writeVoiceModeSettings(patch: Partial<VoiceModeSettings>): void {
  const next = { ...readVoiceModeSettings(), ...patch };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    return;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** What the UI may see: never the token, only whether one is saved. */
export function useVoiceModeSettings(): Omit<VoiceModeSettings, "token"> & {
  readonly hasToken: boolean;
} {
  const settings = useSyncExternalStore(subscribe, readVoiceModeSettings, () => EMPTY);
  return {
    endpoint: settings.endpoint,
    skills: settings.skills,
    hasToken: settings.token.trim() !== "",
  };
}
