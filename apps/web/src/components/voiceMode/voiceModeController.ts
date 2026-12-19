/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
// Custom (tkstang/voice): the page's one voice session, its audio and what the panel shows.
// See fork/features/voice.md.
import { useSyncExternalStore } from "react";

import type { HandleTable } from "./handles.logic";
import { fetchSessionKey } from "./keyEndpoint.logic";
import { browserRealtime } from "./realtimeSocket";
import {
  VoiceSession,
  type VoiceCaption,
  type VoiceEndReason,
  type VoiceStateView,
  type VoiceTools,
} from "./session.logic";
import { VoiceActs, type ActView } from "./acts.logic";
import { ReadBackGate } from "./gate.logic";
import type { VoiceActRequest } from "./intents.logic";
import { createToolHost } from "./toolHost.logic";
import { voiceClock } from "./voiceClock";
import { resolveLaunchTarget } from "./voiceModeLaunch";
import { voiceModeSender } from "./voiceModeSender";
import { startVoiceAudio, type VoiceAudio } from "./voiceModeAudio";
import { onVoiceThreadsChanged, voiceModeReads } from "./voiceModeReads";
import { skillResultNote, skillWatchStep, type SkillWatch } from "./skillResults.logic";
import { readVoiceModeSettings } from "./voiceModeSettings";
import { threadItemKey } from "./voiceReads.logic";

/** A single-thread session's thread (decision V7). */
export interface VoiceModeThread {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
}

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
  /** The thread the session is about: a single-thread session, or one voice narrowed to. */
  readonly about?: { readonly key: string; readonly title: string };
  /** Recent confirmed acts: waiting in their undo delay, sent, or how they ended. */
  readonly acts: readonly ActView[];
}

const IDLE: VoiceStateView = { state: "idle", muted: false };
const CLOSED: VoiceModeView = {
  state: IDLE,
  captions: [],
  level: 0,
  audioFailed: false,
  open: false,
  acts: [],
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

let startThread: VoiceModeThread | undefined;
let navigate: ((environmentId: string, threadId: string) => void) | undefined;
let shownSelection = 0;

function titleOf(key: string): string | undefined {
  return voiceModeReads.items().find((item) => item.key === key)?.title;
}

/** "Answer to Retry webhook deliveries": an act and its thread, for the panel. */
function actLabel(request: VoiceActRequest): string {
  if (request.kind === "launch") return `New thread: ${request.title}`;
  const title =
    titleOf(threadItemKey(request.target.environmentId, request.target.threadId)) ?? "a thread";
  return `${ACT_WORDS[request.kind]} ${title}`;
}

const ACT_WORDS: Record<Exclude<VoiceActRequest["kind"], "launch">, string> = {
  answer: "Answer to",
  reply: "Reply to",
  steer: "Steer",
  snooze: "Snooze",
  unsnooze: "Unsnooze",
  settle: "Settle",
  unsettle: "Unsettle",
  "mark-read": "Mark read:",
  "mark-unread": "Mark unread:",
};

// One for the page: an act in its undo delay still sends after End unless undone.
const acts = new VoiceActs(voiceModeSender, actLabel, {
  note: (text) => session.note(text),
  changed: () => set({ acts: acts.views() }),
  skillLaunched: (launch, owner) => {
    if (owner === undefined || owner !== sessionOwner || !voiceModeRunning()) return;
    skillWatches.push({ ...launch, seenWorking: false });
    stopWatching ??= onVoiceThreadsChanged(checkSkillWatches);
    checkSkillWatches();
  },
});

/** The live session's acts owner; skill runs it launched are watched until they finish (V4). */
let sessionOwner: object | undefined;
let skillWatches: SkillWatch[] = [];
let stopWatching: (() => void) | undefined;

function checkSkillWatches() {
  const owner = sessionOwner;
  const items = voiceModeReads.items();
  skillWatches = skillWatches.filter((watch) => {
    const key = threadItemKey(watch.environmentId, watch.threadId);
    const step = skillWatchStep(
      watch,
      items.find((item) => item.key === key),
    );
    if (step.step === "wait") return true;
    if (step.step === "note") session.note(step.note);
    else
      void voiceModeReads.read(watch.environmentId, watch.threadId).then((state) => {
        if (sessionOwner === owner) session.note(skillResultNote(watch, step.item, state));
      });
    return false;
  });
  if (skillWatches.length === 0) clearSkillWatches();
}

function clearSkillWatches() {
  skillWatches = [];
  stopWatching?.();
  stopWatching = undefined;
}

function tools(handles: HandleTable): VoiceTools {
  const thread = startThread;
  // This session's acts: the only ones its voice undo can reach.
  const owner = {};
  sessionOwner = owner;
  clearSkillWatches();
  return createToolHost({
    acting: {
      gate: new ReadBackGate(acts.forSession(owner), { now: voiceClock }),
      undo: () => acts.undo(owner),
      lastUserTurn: (waitMs) => session.latestUserTurn(waitMs),
      launchTarget: (machine, project) =>
        resolveLaunchTarget(voiceModeReads.machines(), machine, project),
      skills: () => readVoiceModeSettings().skills,
    },
    reads: voiceModeReads,
    handles,
    ...(thread === undefined
      ? {}
      : {
          thread: {
            key: threadItemKey(thread.environmentId, thread.threadId),
            title: thread.title,
          },
        }),
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    focused: (key) => set({ about: { key, title: titleOf(key) ?? "a thread" } }),
  });
}

/** A thread voice names opens in the focused pane (the main window's route). */
function followSelection(state: VoiceStateView) {
  const version = state.selectionVersion ?? 0;
  if (state.selectedKey === undefined || version === shownSelection) return;
  shownSelection = version;
  if (startThread !== undefined) return;
  const item = voiceModeReads.items().find((entry) => entry.key === state.selectedKey);
  if (item !== undefined) navigate?.(item.environmentId, item.threadId);
}

const session = new VoiceSession({
  // The gate's timing evidence and the capture times share this clock.
  now: voiceClock,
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
        frame: (pcm, capturedAt) => session.audio(pcm, capturedAt),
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
      if (terminal) {
        releaseAudio();
        sessionOwner = undefined;
        clearSkillWatches();
      } else audio?.mute(state.muted);
      followSelection(state);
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
  /** Starts a session about everything, or about one thread (V7). */
  start(thread?: VoiceModeThread): void {
    if (voiceModeRunning()) return;
    audioFailed = false;
    startThread = thread;
    shownSelection = 0;
    set({
      ...CLOSED,
      acts: view.acts,
      open: true,
      state: { state: "connecting", muted: false },
      ...(thread === undefined
        ? {}
        : {
            about: {
              key: threadItemKey(thread.environmentId, thread.threadId),
              title: thread.title,
            },
          }),
    });
    void session.start();
  },
  /** Starts again with the last session's scope. */
  restart(): void {
    voiceMode.start(startThread);
  },
  /** Where a thread voice names opens; the main window's router registers it. */
  setNavigator(next: typeof navigate): () => void {
    navigate = next;
    return () => {
      if (navigate === next) navigate = undefined;
    };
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
    if (voiceModeRunning() || view.acts.some((act) => act.state === "waiting")) return;
    set({ ...CLOSED, acts: view.acts });
  },
  /** The panel's Undo: the last act, cancelled in its delay or reversed. */
  async undo(): Promise<void> {
    const result = await acts.undo();
    if ("undone" in result)
      session.note(
        `Thomas undid the ${result.undone} with the Undo button${result.sent ? "; it was reversed" : "; it was never sent"}. Acknowledge briefly.`,
      );
    else if (result.error === "undo-unknown")
      session.note(
        "Thomas pressed Undo; the reversal was sent, but it's unknown whether T3 received it. Tell him to check in T3; it won't be sent again.",
      );
  },
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useVoiceMode(): VoiceModeView {
  return useSyncExternalStore(subscribe, () => view);
}
