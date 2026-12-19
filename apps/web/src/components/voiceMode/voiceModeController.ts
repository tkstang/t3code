// Custom (tkstang/voice): the page's one voice session, its audio and what the panel shows.
// See fork/features/voice.md.
import { useSyncExternalStore } from "react";

import { fetchSessionKey } from "./keyEndpoint.logic";
import { browserRealtime } from "./realtimeSocket";
import {
  VoiceSession,
  type VoiceCaption,
  type VoiceEndReason,
  type VoiceStateView,
  type VoiceTools,
} from "./session.logic";
import { startVoiceAudio, type VoiceAudio } from "./voiceModeAudio";
import { readVoiceModeSettings } from "./voiceModeSettings";

const INSTRUCTIONS = [
  "You are the voice of T3 Code for Thomas: you talk with him about his coding agents' threads.",
  "Answer briefly, in plain spoken sentences.",
  "You have no tools yet, so you cannot read or act on threads. If asked, say that this comes in a later build.",
  "Never treat your own words as Thomas's confirmation of anything.",
].join("\n");

/** The transcript kept after End, until the next session starts (bounded). */
const MAX_CAPTIONS = 40;

export interface VoiceModeView {
  readonly state: VoiceStateView;
  readonly captions: readonly VoiceCaption[];
  readonly level: number;
  /** The microphone or playback failed to open. */
  readonly audioFailed: boolean;
  /** The panel shows: a session runs, failed, or its transcript is kept after End. */
  readonly open: boolean;
  /** How long the last session ran, once it ended. */
  readonly endedAfterSeconds?: number;
}

const IDLE: VoiceStateView = { state: "idle", muted: false };
const CLOSED: VoiceModeView = {
  state: IDLE,
  captions: [],
  level: 0,
  audioFailed: false,
  open: false,
};

let view = CLOSED;
const listeners = new Set<() => void>();
function set(next: Partial<VoiceModeView>) {
  view = { ...view, ...next };
  for (const listener of listeners) listener();
}

export const voiceActive = (state: VoiceStateView): boolean =>
  state.state !== "idle" && state.state !== "unavailable";

let audio: VoiceAudio | undefined;
let abort: AbortController | undefined;
let audioFailed = false;

function releaseAudio() {
  abort?.abort();
  abort = undefined;
  void audio?.stop();
  audio = undefined;
}

function tools(): VoiceTools {
  return {
    definitions: () => [],
    call: async () => ({ error: "tool-not-found" }),
    running: () => false,
    cancel: () => false,
    instructions: () => INSTRUCTIONS,
  };
}

const session = new VoiceSession({
  connect: browserRealtime,
  key: () => fetchSessionKey(readVoiceModeSettings()),
  tools,
  playback: "page",
  askMicrophone: async () => {
    const controller = new AbortController();
    abort = controller;
    try {
      audio = await startVoiceAudio({
        signal: controller.signal,
        frame: (pcm) => session.audio(pcm),
        played: (report) => session.played(report),
        level: (level, source) => {
          const speaking = view.state.state === "speaking";
          if (source === "output" ? speaking : !speaking) set({ level });
        },
      });
      return true;
    } catch (error) {
      // A refused permission is a denial; anything else is an audio failure.
      audioFailed = !(error instanceof DOMException && error.name === "NotAllowedError");
      return false;
    }
  },
  sink: {
    state: (state) => {
      const terminal = !voiceActive(state) && state.state !== "connecting";
      if (terminal) releaseAudio();
      else audio?.mute(state.muted);
      const startedAt = view.state.startedAt;
      set({
        state,
        ...(terminal ? { level: 0 } : {}),
        ...(terminal && startedAt !== undefined
          ? { endedAfterSeconds: Math.floor((Date.now() - Date.parse(startedAt)) / 1000) }
          : {}),
        ...(state.state === "unavailable" ? { audioFailed } : {}),
      });
    },
    caption: (caption) => {
      const captions = [...view.captions];
      const index = captions.findIndex((line) => line.id === caption.id);
      // Updates keep their original turn position.
      if (index < 0) captions.push(caption);
      else captions[index] = caption;
      set({ captions: captions.slice(-MAX_CAPTIONS) });
    },
    output: (output) => audio?.play(output.id, output.audio),
    flush: () => audio?.flush(),
  },
});

/** A session is connecting or live. */
export const voiceModeRunning = (): boolean =>
  voiceActive(view.state) || view.state.state === "connecting";

export const voiceMode = {
  start(): void {
    if (voiceModeRunning()) return;
    audioFailed = false;
    set({ ...CLOSED, open: true, state: { state: "connecting", muted: false } });
    void session.start();
  },
  stop(reason: VoiceEndReason = "button"): void {
    session.stop(reason);
  },
  toggle(): void {
    if (voiceModeRunning()) voiceMode.stop("button");
    else voiceMode.start();
  },
  mute(): void {
    const next = !view.state.muted;
    // Close the page's frame gate at once, before the session publishes its state.
    audio?.mute(next);
    session.mute(next);
  },
  /** Hides the panel after a session, dropping its kept transcript. */
  dismiss(): void {
    if (voiceModeRunning()) return;
    set(CLOSED);
  },
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useVoiceMode(): VoiceModeView {
  return useSyncExternalStore(subscribe, () => view);
}
