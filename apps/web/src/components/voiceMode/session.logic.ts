// Custom (tkstang/voice): ported from Switchboard src/core/voice/session.ts at 782442c. See fork/features/voice.md.
import { HandleTable } from "./handles.logic";
import type { VoiceKeyFailure } from "./keyEndpoint.logic";
import { toolLabel, toolPresentation, type VoiceToolLine } from "./presentation.logic";
import {
  AUDIO_BYTES_PER_MS,
  decodeServerEvent,
  DEFAULT_REALTIME_MODEL,
  SERVER_VAD,
  sessionUpdate,
  type ClientEvent,
  type ConnectRealtime,
  type RealtimeTool,
  type RealtimeTransport,
  type ServerEvent,
} from "./realtime.logic";
import { normalizeSpoken } from "./readback.logic";
import { redact } from "./redact.logic";
import { SpendMeter } from "./spend.logic";

/**
 * The voice session: a state machine over one Realtime socket. Every microphone frame goes to the
 * server in every live state unless muted, so speech over a tool call or a read-back still reaches
 * turn detection. Each start fetches a 60-second key and drops it after connecting.
 */

/** One microphone frame, at most (§3). */
export const MAX_AUDIO_FRAME_BYTES = 16 * 1024;
/** One `voice.output` push, at most; longer deltas are split. */
export const MAX_OUTPUT_FRAME_BYTES = 16 * 1024;
export const IDLE_END_MS = 2 * 60_000;
export const SESSION_LIMIT_MS = 30 * 60_000;
/** Switchboard-defined: opening the socket and configuring the session. */
export const CONNECT_TIMEOUT_MS = 15_000;
/** A capped session bounds each response so the estimate holds (§1 Spend). */
export const CAPPED_MAX_OUTPUT_TOKENS = 1_024;
/** A turn starting this soon after the assistant's audio ended may be its echo. */
const ASSISTANT_ECHO_GUARD_MS = 300;
/** After a barge-in flush, the assistant counts as audible this much longer. */
const FLUSH_MARGIN_MS = 500;
/** After assistant words with an undo word, a turn this soon may echo them. */
const ASSISTANT_UNDO_ECHO_MS = 3_000;
const UNDO_WORDS = /\b(?:undo|cancel|revert|take|stop|send)\b/u;
/** A drained report this close to what was received counts as all played. */
const PLAYED_TOLERANCE_MS = 50;

export type VoiceStateName =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  /** A read-back played out; waiting for Thomas's spoken yes (§8). */
  | "confirming"
  | "unavailable";

/** Why a session can't run (§1); the key endpoint's codes come from `keyEndpoint.logic.ts`. */
export type VoiceUnavailableCode = VoiceKeyFailure | "voice-socket-failed" | "microphone-denied";

/** Why a session ended. */
export type VoiceEndReason =
  | "button"
  | "escape"
  | "window-closed"
  | "idle"
  | "time-limit"
  | "spend-cap";

/** What the page renders. */
export interface VoiceStateView {
  readonly state: VoiceStateName;
  readonly muted: boolean;
  /** The tool running while `thinking`. */
  readonly tool?: string;
  readonly lines?: readonly VoiceToolLine[];
  readonly selectedKey?: string;
  /** A fresh thread-targeting tool result, including repeated keys. */
  readonly selectionVersion?: number;
  readonly coverage?: { readonly title: string; readonly sentence: string };
  readonly readBack?: {
    readonly text: string;
    readonly action: string;
    readonly expiresAt?: string;
    readonly selectedKey?: string;
    readonly launch?: {
      readonly provider: string;
      readonly model: string;
      readonly runtimeMode: string;
    };
  };
  readonly code?: VoiceUnavailableCode;
  /** On `idle` after a session: why it ended. */
  readonly ended?: VoiceEndReason;
  /** When the session reached `listening` (ISO). */
  readonly startedAt?: string;
  /** USD counted from usage so far (K7). */
  readonly spentUsd?: number;
}

export interface VoiceCaption {
  /** A per-session caption ID (`c1`, …); a later push replaces its text. */
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly final: boolean;
}

export interface VoiceOutput {
  /** A per-session audio ID (`a1`, …), one per response audio item. */
  readonly id: string;
  /** PCM16 LE mono 24 kHz. */
  readonly audio: Uint8Array;
}

export interface VoicePlayed {
  readonly id: string;
  /** How much of the item has played, in ms. */
  readonly ms: number;
  /** The page's queue ran out after this item. */
  readonly drained: boolean;
}

/** Where the session's pushes go (main sends them to the inbox page). */
export interface VoiceSink {
  state(view: VoiceStateView): void;
  caption(caption: VoiceCaption): void;
  output(output: VoiceOutput): void;
  /** Drop queued playback: a barge-in, or the session ended. */
  flush(reason: "barge-in" | "end"): void;
}

/** The confirmation gate's surface the session drives (§8); `gate.logic.ts` implements it. */
export interface VoiceGate {
  attach(listener: { note(text: string): void; changed(): void }): void;
  cancel(): boolean;
  end(): void;
  confirming(): boolean;
  presentation(): VoiceStateView["readBack"] | undefined;
  readBackResponse(): string | undefined;
  readBackDone(responseId: string, completed: boolean, played: boolean): void;
  responseStarted(responseId: string): void;
  transcript(responseId: string, text: string): void;
  speechStarted(itemId: string, startedAt?: number, latestStartedAt?: number): void;
  transcription(itemId: string, text: string): void;
  transcriptionFailed(itemId: string): void;
}

/** The tools a session offers (`VoiceToolHost`). */
export interface VoiceTools {
  definitions(): readonly RealtimeTool[];
  call(name: string, argumentsJson: string): Promise<unknown>;
  running(): boolean;
  cancel(): boolean;
  /** The session instructions, written by the page, never by the model. */
  instructions(): string;
  /** The confirmation gate, when the session may act (§8). */
  readonly gate?: VoiceGate;
}

/** What a start gets from the key endpoint. */
export type VoiceKeyResult =
  | {
      readonly ok: true;
      readonly key: string;
      readonly model: string;
      readonly voice: string;
    }
  | { readonly ok: false; readonly code: VoiceKeyFailure };

export interface VoiceSessionOptions {
  readonly connect: ConnectRealtime;
  /** Asked at each start, for a fresh short-lived key. */
  readonly key: () => Promise<VoiceKeyResult>;
  /** One tool host per session, over that session's handles. */
  readonly tools: (handles: HandleTable) => VoiceTools;
  readonly sink: VoiceSink;
  /** Microphone access, asked before connecting; false is a denial. */
  readonly askMicrophone?: () => Promise<boolean>;
  /**
   * A spend cap for agent-driven checks only (§1 Spend, §10); Thomas's
   * sessions have none.
   */
  readonly spendCapUsd?: number;
  /**
   * `page`: the page reports what played (`voice.played`), and a reply
   * ends when it has. `none`: no page (a plain-Node harness); a reply ends
   * when its audio has arrived.
   */
  readonly playback?: "page" | "none";
  readonly idleMs?: number;
  readonly limitMs?: number;
  readonly connectTimeoutMs?: number;
  readonly now?: () => number;
}

export type VoiceStartResult =
  | { readonly ok: true; readonly state: VoiceStateView }
  /** A session is already running on this installation (§1). */
  | {
      readonly ok: false;
      readonly code: "voice-session-limit";
      readonly state: VoiceStateView;
    };

/** The states that accept microphone audio when not muted (§1). */
const AUDIO_STATES: ReadonlySet<VoiceStateName> = new Set([
  "listening",
  "thinking",
  "speaking",
  "confirming",
]);

/** Whether a frame is sent in this state: every live state, unless muted. */
export function acceptsAudio(view: VoiceStateView): boolean {
  return AUDIO_STATES.has(view.state) && !view.muted;
}

interface ResponseTrack {
  /** Ended (`response.done`), or cancelled by a barge-in. */
  done: boolean;
  /** Function calls of this response still running. */
  pending: number;
  calls: number;
  /**
   * No further response is asked for this one's calls: already asked, or
   * it didn't complete (cancelled, failed, interrupted by speech).
   */
  continued: boolean;
  /** `response.done`'s status; cancelled by a barge-in otherwise. */
  completed: boolean;
}

/**
 * The server refuses a `response.create` while another response is active.
 * The core asks for a response only to continue after its tools, so this
 * refusal is always of one of those; it is retried when that response ends.
 */
const ACTIVE_RESPONSE = "conversation_already_has_active_response";
/** A cancel that raced the response's end: harmless. */
const CANCEL_NOT_ACTIVE = "response_cancel_not_active";

interface OutputItem {
  readonly id: string;
  readonly itemId: string;
  readonly responseId: string;
  readonly contentIndex: number;
  receivedBytes: number;
  playedMs: number;
  audioDone: boolean;
  drained: boolean;
  finished: boolean;
}

/** One session's state, dropped whole when it ends. */
class Live {
  transport: RealtimeTransport | undefined;
  readonly handles = new HandleTable();
  readonly tools: VoiceTools;
  spend: SpendMeter;
  /** Session-cumulative PCM timeline: only accepted appends advance it. */
  inputMs = 0;
  inputOriginKnown = true;
  /** `at`: capture time (can only read early); `late`: arrival time (can only read late). */
  readonly inputSpans: { start: number; end: number; at: number; late: number }[] = [];
  ready = false;
  muted = false;
  startedAt: number | undefined;
  lastActivity: number;
  tool: string | undefined;
  readonly lines: VoiceToolLine[] = [];
  lineSeq = 0;
  selectedKey: string | undefined;
  selectionVersion = 0;
  coverage: VoiceStateView["coverage"];
  /** Speech stopped; the server's response hasn't started. */
  awaitingTurn = false;
  /** The core asked for a response; it hasn't started or been refused. */
  awaitingCreate = false;
  /** A continuation waits for the active response to end (§3). */
  deferred = false;
  /** Thomas is speaking: server VAD's response to his turn will answer the call outputs already sent. */
  userSpeaking = false;
  pendingCalls = 0;
  readonly responses = new Map<string, ResponseTrack>();
  readonly outputs = new Map<string, OutputItem>();
  readonly captions = new Map<string, { id: string; text: string }>();
  /** Thomas's latest speech turn, and its transcript once it completes ('' when it failed). */
  lastTurn:
    | {
        id: string;
        text?: string;
        /** It began while the assistant was audible, or too soon after: it may be its echo. */
        overAssistant: boolean;
        /** Its capture-clock onset, when known. */
        onset?: number;
        /** The assistant's words when it began, so a later caption can't erase them. */
        assistantWords: string;
        /** When the assistant's audio had last ended, as of its start. */
        assistantEndAt?: number;
        settled: Promise<void>;
        settle: () => void;
      }
    | undefined;
  /** When the assistant's audio last finished playing. */
  assistantEndAt: number | undefined = undefined;
  /** The assistant's latest words, to tell its echo from Thomas. */
  assistantText = "";
  outputSeq = 0;
  captionSeq = 0;
  readonly timers: ReturnType<typeof setTimeout>[] = [];
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  settle: (() => void) | undefined;

  constructor(tools: (handles: HandleTable) => VoiceTools, model: string, now: number) {
    this.tools = tools(this.handles);
    this.spend = new SpendMeter(model);
    this.lastActivity = now;
  }
}

export class VoiceSession {
  readonly #options: VoiceSessionOptions;
  readonly #now: () => number;
  #live: Live | undefined;
  #view: VoiceStateView = { state: "idle", muted: false };
  #published = "";

  constructor(options: VoiceSessionOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** The current state. */
  view(): VoiceStateView {
    return this.#view;
  }

  /**
   * Whether a session the user started is under way (connecting or live):
   * the page holds the microphone only while this holds (§3).
   */
  active(): boolean {
    return this.#live !== undefined;
  }

  /**
   * Starts a session; resolves once it is `listening` or `unavailable`.
   * One session per installation: a second start while one runs is
   * refused and leaves it alone.
   */
  async start(): Promise<VoiceStartResult> {
    if (this.#live !== undefined) {
      return { ok: false, code: "voice-session-limit", state: this.#view };
    }
    const live = new Live(this.#options.tools, DEFAULT_REALTIME_MODEL, this.#now());
    this.#live = live;
    this.#set({ state: "connecting", muted: false });
    const settled = new Promise<void>((resolve) => (live.settle = resolve));

    const ask = this.#options.askMicrophone;
    if (ask !== undefined) {
      let granted = false;
      try {
        granted = await ask();
      } catch {
        granted = false;
      }
      if (!granted) {
        this.#fail(live, "microphone-denied");
        return { ok: true, state: this.#view };
      }
    }
    if (this.#live !== live) {
      return { ok: true, state: this.#view };
    }
    let key: VoiceKeyResult;
    try {
      key = await this.#options.key();
    } catch {
      key = { ok: false, code: "voice-endpoint-unreachable" };
    }
    if (this.#live !== live) {
      return { ok: true, state: this.#view };
    }
    if (!key.ok) {
      this.#fail(live, key.code);
      return { ok: true, state: this.#view };
    }
    live.spend = new SpendMeter(key.model);
    const result = await this.#options.connect(
      { model: key.model, apiKey: key.key },
      {
        event: (value) => this.#onEvent(live, value),
        closed: () => this.#fail(live, "voice-socket-failed"),
      },
    );
    if (this.#live !== live) {
      // Ended while connecting.
      if (result.ok) {
        result.transport.close();
      }
      return { ok: true, state: this.#view };
    }
    if (!result.ok) {
      this.#fail(live, "voice-socket-failed");
      return { ok: true, state: this.#view };
    }
    live.transport = result.transport;
    live.tools.gate?.attach({
      note: (text) => this.#note(live, text),
      changed: () => this.#derive(live),
    });
    const capped = this.#options.spendCapUsd !== undefined;
    this.#send(
      live,
      sessionUpdate({
        instructions: live.tools.instructions(),
        tools: live.tools.definitions(),
        turnDetection: SERVER_VAD,
        voice: key.voice,
        ...(capped ? { maxOutputTokens: CAPPED_MAX_OUTPUT_TOKENS } : {}),
      }),
    );
    live.timers.push(
      setTimeout(() => {
        if (!live.ready) {
          this.#fail(live, "voice-socket-failed");
        }
      }, this.#options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS),
    );
    await settled;
    return { ok: true, state: this.#view };
  }

  /**
   * Ends the session. Esc with a read-back open refuses the proposal
   * instead, and the session goes on (§8).
   */
  stop(reason: VoiceEndReason): VoiceStateView {
    const live = this.#live;
    if (reason === "escape" && live?.tools.gate?.cancel() === true) {
      return this.#view;
    }
    if (live !== undefined) {
      this.#end(live, { state: "idle", muted: false, ended: reason });
    }
    return this.#view;
  }

  mute(muted: boolean): VoiceStateView {
    const live = this.#live;
    if (live?.ready === true) {
      live.muted = muted;
      this.#derive(live);
    }
    return this.#view;
  }

  /**
   * One microphone frame (PCM16 LE mono 24 kHz): sent in every live state
   * unless muted, at most 16 KB and a whole number of samples.
   */
  audio(
    frame: Uint8Array,
    /** When the frame's last sample was captured; the arrival time when the page can't say. */
    capturedAt?: number,
  ): { readonly accepted: boolean } {
    const live = this.#live;
    if (
      live === undefined ||
      !acceptsAudio(this.#view) ||
      frame.byteLength === 0 ||
      frame.byteLength > MAX_AUDIO_FRAME_BYTES ||
      frame.byteLength % 2 !== 0
    ) {
      return { accepted: false };
    }
    const duration = frame.byteLength / AUDIO_BYTES_PER_MS;
    live.inputSpans.push({
      start: live.inputMs,
      end: live.inputMs + duration,
      // The capture time from the page's audio clock, so a delayed frame can't push an onset
      // past the confirmation guard; arrival time is only a fallback.
      at: Math.min(capturedAt ?? this.#now(), this.#now()) - duration,
      late: this.#now() - duration,
    });
    live.inputMs += duration;
    this.#send(live, {
      type: "input_audio_buffer.append",
      audio: bytesToBase64(frame),
    });
    return { accepted: true };
  }

  /**
   * A text input turn (§10: the live-check harness drives a session with
   * no microphone): the text as a user message, then a response. Only
   * while `listening`, so it never talks over a reply or a pending turn;
   * false when refused.
   */
  say(text: string): boolean {
    const live = this.#live;
    if (
      live === undefined ||
      !live.ready ||
      this.#view.state !== "listening" ||
      text.trim() === ""
    ) {
      return false;
    }
    this.#touch(live);
    this.#send(live, {
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text }],
      },
    });
    this.#requestResponse(live);
    if (this.#live === live) {
      this.#derive(live);
    }
    return true;
  }

  /**
   * A note from the page's acts to the model (an act sent after its undo delay failed, or its
   * outcome is unknown). Dropped when no session is live.
   */
  note(text: string): void {
    const live = this.#live;
    if (live?.ready === true) this.#note(live, text);
  }

  /**
   * What Thomas said in his latest speech turn, waiting up to `waitMs` for its transcription,
   * which can finish after the model has already answered the turn. Undefined when unknown.
   */
  async latestUserTurn(waitMs = 2_000): Promise<
    | {
        readonly id: string;
        readonly text: string;
        /** Started over or right after the assistant's audio, or its words are the assistant's. */
        readonly mayBeEcho: boolean;
      }
    | undefined
  > {
    const turn = this.#live?.lastTurn;
    if (turn === undefined) return undefined;
    if (turn.text === undefined) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        turn.settled,
        new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs))),
      ]);
      clearTimeout(timer);
    }
    if (turn.text === undefined || turn.text === "") return undefined;
    const said = normalizeSpoken(turn.text);
    // Judged by what the assistant had said when the turn began. An undo word it had just said can
    // come back near-verbatim ("undo it" as "undo that"), so a turn soon after may be its echo.
    const assistant = ` ${turn.assistantWords} `;
    const saidUndo = UNDO_WORDS.test(assistant);
    const soonAfter =
      turn.assistantEndAt === undefined ||
      turn.onset === undefined ||
      turn.onset < turn.assistantEndAt + ASSISTANT_UNDO_ECHO_MS;
    return {
      id: turn.id,
      text: turn.text,
      mayBeEcho: turn.overAssistant || assistant.includes(` ${said} `) || (saidUndo && soonAfter),
    };
  }

  #turnHeard(live: Live, itemId: string, text: string): void {
    const turn = live.lastTurn;
    if (turn?.id !== itemId) return;
    turn.text = text;
    turn.settle();
  }

  /** The page's played position for one audio item (§3). */
  played(report: VoicePlayed): void {
    const live = this.#live;
    const item =
      live === undefined
        ? undefined
        : [...live.outputs.values()].find((entry) => entry.id === report.id);
    if (live === undefined || item === undefined || item.finished) {
      return;
    }
    const received = item.receivedBytes / AUDIO_BYTES_PER_MS;
    if (report.ms > item.playedMs) {
      item.playedMs = Math.min(report.ms, received);
      this.#touch(live);
    }
    item.drained = report.drained;
    this.#finishIfPlayed(item);
    this.#readBackPlayed(live);
    this.#derive(live);
  }

  #onEvent(live: Live, value: unknown): void {
    if (this.#live !== live) {
      return;
    }
    const decoded = decodeServerEvent(value);
    if (!decoded.ok) {
      if (decoded.type === "input_audio_buffer.cleared") {
        // Clear's effect on the session offset is not documented. Refuse
        // confirmation for this connection rather than invent a new origin.
        live.inputOriginKnown = false;
      }
      return;
    }
    const event = decoded.event;
    switch (event.type) {
      case "session.updated":
        if (!live.ready) {
          this.#ready(live);
        }
        return;
      case "error":
        // Before ready, the configuration was refused. After, an error
        // doesn't end the session, but it can answer what was awaited.
        if (!live.ready) {
          this.#fail(live, "voice-socket-failed");
          return;
        }
        this.#serverError(live, event.error.code ?? undefined);
        break;
      case "input_audio_buffer.speech_started": {
        this.#touch(live);
        const settled = Promise.withResolvers<void>();
        const onset = this.#inputOnset(live, event.audio_start_ms ?? undefined, "at");
        live.lastTurn = {
          id: event.item_id,
          ...(onset === undefined ? {} : { onset }),
          assistantWords: normalizeSpoken(live.assistantText),
          ...(live.assistantEndAt === undefined ? {} : { assistantEndAt: live.assistantEndAt }),
          overAssistant:
            [...live.outputs.values()].some((item) => !item.finished) ||
            onset === undefined ||
            (live.assistantEndAt !== undefined &&
              onset < live.assistantEndAt + ASSISTANT_ECHO_GUARD_MS),
          settled: settled.promise,
          settle: settled.resolve,
        };
        live.tools.gate?.speechStarted(
          event.item_id,
          this.#inputOnset(live, event.audio_start_ms ?? undefined, "at"),
          // Past VAD's prefix padding on the appended-audio timeline, not in wall time: muted
          // frames never join it, so the padding could otherwise reach back before a mute.
          this.#inputOnset(
            live,
            event.audio_start_ms == null
              ? undefined
              : event.audio_start_ms + SERVER_VAD.prefix_padding_ms,
            "late",
          ) ?? (event.audio_start_ms == null ? undefined : this.#now()),
        );
        live.awaitingTurn = false;
        live.userSpeaking = true;
        // His turn's own response answers what a continuation would.
        live.deferred = false;
        this.#bargeIn(live);
        break;
      }
      case "input_audio_buffer.speech_stopped":
        this.#touch(live);
        live.userSpeaking = false;
        live.awaitingTurn = true;
        break;
      case "response.created":
        if (event.response.id !== undefined && event.response.id !== null) {
          this.#response(live, event.response.id);
        }
        break;
      case "conversation.item.input_audio_transcription.delta":
        this.#touch(live);
        this.#caption(live, event.item_id, "user", event.delta, false, true);
        return;
      case "conversation.item.input_audio_transcription.completed":
        this.#touch(live);
        live.spend.addTranscription(event.usage ?? undefined);
        this.#caption(live, event.item_id, "user", event.transcript, true);
        this.#turnHeard(live, event.item_id, event.transcript);
        live.tools.gate?.transcription(event.item_id, event.transcript);
        break;
      case "conversation.item.input_audio_transcription.failed":
        if (typeof event.item_id === "string") {
          this.#turnHeard(live, event.item_id, "");
          live.tools.gate?.transcriptionFailed(event.item_id);
        }
        break;
      case "response.output_audio.delta":
        this.#response(live, event.response_id);
        this.#audioDelta(live, event);
        break;
      case "response.output_audio.done": {
        this.#response(live, event.response_id);
        const item = live.outputs.get(event.item_id);
        if (item !== undefined) {
          item.audioDone = true;
          this.#finishIfPlayed(item);
        }
        break;
      }
      case "response.output_audio_transcript.delta":
        this.#response(live, event.response_id);
        this.#caption(live, event.item_id, "assistant", event.delta, false, true);
        return;
      case "response.output_audio_transcript.done":
        this.#response(live, event.response_id);
        this.#caption(live, event.item_id, "assistant", event.transcript, true);
        live.tools.gate?.responseStarted(event.response_id);
        live.tools.gate?.transcript(event.response_id, event.transcript);
        break;
      case "response.function_call_arguments.done":
        this.#functionCall(live, event);
        break;
      case "response.done":
        this.#responseDone(live, event);
        if (this.#live !== live) {
          return;
        }
        break;
      default:
        return;
    }
    this.#readBackPlayed(live);
    this.#derive(live);
  }

  /** Map the reported padded offset without adding prefix padding or using event arrival. */
  #inputOnset(live: Live, offset: number | undefined, clock: "at" | "late"): number | undefined {
    if (!live.inputOriginKnown || offset === undefined || !Number.isFinite(offset) || offset < 0) {
      return undefined;
    }
    const span = live.inputSpans.find((entry) => offset >= entry.start && offset < entry.end);
    return span === undefined ? undefined : span[clock] + offset - span.start;
  }

  /**
   * Tells the gate when the read-back response has ended with its audio
   * played out: drained on the page, or, with no page, arrived (§3).
   */
  #readBackPlayed(live: Live): void {
    const gate = live.tools.gate;
    const id = gate?.readBackResponse();
    const track = id === undefined ? undefined : live.responses.get(id);
    if (gate === undefined || id === undefined || track?.done !== true) {
      return;
    }
    const items = [...live.outputs.values()].filter((item) => item.responseId === id);
    if (items.length > 0 && items.every((item) => item.receivedBytes > 0 && item.finished)) {
      gate.readBackDone(id, track.completed, true);
    }
  }

  /** A note from the core to the model (§8), then a response to it. */
  #note(live: Live, text: string): void {
    if (this.#live !== live) {
      return;
    }
    this.#send(live, {
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "system",
        content: [{ type: "input_text", text }],
      },
    });
    this.#requestResponse(live);
    this.#derive(live);
  }

  #ready(live: Live): void {
    live.ready = true;
    live.startedAt = this.#now();
    live.lastActivity = live.startedAt;
    live.timers.push(
      setTimeout(
        () => this.#end(live, { state: "idle", muted: false, ended: "time-limit" }),
        this.#options.limitMs ?? SESSION_LIMIT_MS,
      ),
    );
    this.#armIdle(live, this.#options.idleMs ?? IDLE_END_MS);
    this.#derive(live);
    live.settle?.();
  }

  /** The response an event belongs to, tracked from its first event. */
  #response(live: Live, id: string): ResponseTrack {
    let track = live.responses.get(id);
    if (track === undefined) {
      track = {
        done: false,
        pending: 0,
        calls: 0,
        continued: false,
        completed: false,
      };
      live.responses.set(id, track);
      live.awaitingTurn = false;
      live.awaitingCreate = false;
    }
    this.#touch(live);
    return track;
  }

  #audioDelta(
    live: Live,
    event: Extract<ServerEvent, { type: "response.output_audio.delta" }>,
  ): void {
    const bytes = base64ToBytes(event.delta);
    if (bytes.byteLength === 0) {
      return;
    }
    let item = live.outputs.get(event.item_id);
    if (item === undefined) {
      live.outputSeq += 1;
      item = {
        id: `a${live.outputSeq}`,
        itemId: event.item_id,
        responseId: event.response_id,
        contentIndex: event.content_index ?? 0,
        receivedBytes: 0,
        playedMs: 0,
        audioDone: false,
        drained: false,
        finished: false,
      };
      live.outputs.set(event.item_id, item);
      // The first spoken response after a proposal is its read-back; one
      // that only calls tools isn't (§8).
      live.tools.gate?.responseStarted(event.response_id);
    }
    if (item.finished) {
      // Audio still arriving for an item flushed by a barge-in.
      return;
    }
    // A previous drain covers only bytes received before that report.
    item.drained = false;
    item.receivedBytes += bytes.byteLength;
    for (let at = 0; at < bytes.byteLength; at += MAX_OUTPUT_FRAME_BYTES) {
      this.#options.sink.output({
        id: item.id,
        audio: new Uint8Array(bytes.subarray(at, at + MAX_OUTPUT_FRAME_BYTES)),
      });
    }
  }

  #finishIfPlayed(item: OutputItem): void {
    if (!item.audioDone || item.finished) {
      return;
    }
    const received = item.receivedBytes / AUDIO_BYTES_PER_MS;
    if (
      this.#options.playback === "none" ||
      (item.drained && item.playedMs + PLAYED_TOLERANCE_MS >= received)
    ) {
      item.finished = true;
      if (this.#live !== undefined) this.#live.assistantEndAt = this.#now();
    }
  }

  /**
   * Barge-in: flush playback, cancel a response still being built, and truncate each unfinished
   * audio item at what played (clamped to what arrived; the API refuses a point past it), so the
   * model's context matches what was heard.
   */
  #bargeIn(live: Live): void {
    const playing = [...live.outputs.values()].filter((item) => !item.finished);
    const building = [...live.responses.values()].filter((track) => !track.done);
    if (building.length > 0) {
      this.#send(live, { type: "response.cancel" });
      // Cancelled, with or without audio yet: the reply is over, and a
      // call it made isn't followed by another response. Its
      // `response.done` still arrives and is counted.
      for (const track of building) {
        track.done = true;
        track.continued = true;
      }
    }
    if (playing.length === 0) {
      return;
    }
    this.#options.sink.flush("barge-in");
    // The flush lands asynchronously and audio already queued still plays: count the assistant
    // as audible a little longer, so its echo can't pass for Thomas.
    live.assistantEndAt = this.#now() + FLUSH_MARGIN_MS;
    for (const item of playing) {
      const received = Math.floor(item.receivedBytes / AUDIO_BYTES_PER_MS);
      const end = Math.max(0, Math.min(Math.floor(item.playedMs), received));
      if (end < received || !item.audioDone) {
        this.#send(live, {
          type: "conversation.item.truncate",
          item_id: item.itemId,
          content_index: item.contentIndex,
          audio_end_ms: end,
        });
      }
      item.finished = true;
    }
  }

  #caption(
    live: Live,
    itemId: string,
    role: "user" | "assistant",
    text: string,
    final: boolean,
    delta = false,
  ): void {
    const key = `${role}:${itemId}`;
    let caption = live.captions.get(key);
    if (caption === undefined) {
      live.captionSeq += 1;
      caption = { id: `c${live.captionSeq}`, text: "" };
      live.captions.set(key, caption);
    }
    // Retain the redactor's bounded lookahead so a credential crossing the
    // display limit is masked before clipping. No unbounded transcript.
    caption.text = (delta ? caption.text + text : text).slice(0, 8000);
    if (role === "assistant") live.assistantText = caption.text;
    if (live.captions.size > 12) live.captions.delete(live.captions.keys().next().value!);
    this.#options.sink.caption({
      id: caption.id,
      role,
      text: redact(caption.text, 4000),
      final,
    });
  }

  /** A function call (§4): answered by the core's tools, then the model continues. */
  #functionCall(
    live: Live,
    event: Extract<ServerEvent, { type: "response.function_call_arguments.done" }>,
  ): void {
    const track = this.#response(live, event.response_id);
    track.pending += 1;
    track.calls += 1;
    live.pendingCalls += 1;
    live.tool = toolLabel(event.name);
    const line = ++live.lineSeq;
    live.lines.push({ id: line, text: toolLabel(event.name), running: true });
    if (live.lines.length > 6) live.lines.shift();
    void live.tools.call(event.name, event.arguments).then(
      (result) => this.#callDone(live, track, event.call_id, result, event.name, line),
      () => this.#callDone(live, track, event.call_id, { error: "tool-failed" }, event.name, line),
    );
  }

  #callDone(
    live: Live,
    track: ResponseTrack,
    callId: string,
    result: unknown,
    name: string,
    line: number,
  ): void {
    if (this.#live !== live) {
      return;
    }
    const display = toolPresentation(name, result, live.handles);
    const at = live.lines.findIndex((entry) => entry.id === line);
    if (at >= 0) live.lines[at] = { id: line, text: display.text, running: false };
    const selectedKey =
      display.selectedKey ??
      (name === "propose_action" &&
      typeof result === "object" &&
      result !== null &&
      !("error" in result)
        ? live.tools.gate?.presentation()?.selectedKey
        : undefined);
    if (selectedKey !== undefined) {
      live.selectedKey = selectedKey;
      live.selectionVersion += 1;
    }
    if (name === "get_activity" || name === "get_attention") live.coverage = display.coverage;
    this.#touch(live);
    this.#send(live, {
      type: "conversation.item.create",
      item: {
        type: "function_call_output",
        call_id: callId,
        output: JSON.stringify(result),
      },
    });
    track.pending -= 1;
    live.pendingCalls -= 1;
    if (live.pendingCalls === 0) {
      live.tool = undefined;
    }
    this.#continue(live, track);
    if (this.#live === live) {
      this.#derive(live);
    }
  }

  #responseDone(live: Live, event: Extract<ServerEvent, { type: "response.done" }>): void {
    // With no ID, the response can't be told apart: every open one ends.
    const id = event.response.id;
    const tracks =
      id === undefined || id === null
        ? [...live.responses.values()].filter((track) => !track.done)
        : [this.#response(live, id)];
    if (id === undefined || id === null) {
      // It may be the one a turn or a request was waiting for.
      live.awaitingTurn = false;
      live.awaitingCreate = false;
    }
    for (const track of tracks) {
      // Cancelled by a barge-in stays not completed, whatever arrives.
      track.completed = event.response.status === "completed" && !track.done;
      track.done = true;
      // Only a completed response is continued after its calls.
      if (event.response.status !== "completed") {
        track.continued = true;
      }
    }
    this.#touch(live);
    live.spend.addResponse(event.response.usage ?? undefined);
    // The server may start the next response itself (server VAD), so a
    // capped session stops once the next one could pass the cap.
    if (this.#capReached(live)) {
      this.#end(live, { state: "idle", muted: false, ended: "spend-cap" });
      return;
    }
    for (const track of tracks) {
      this.#continue(live, track);
    }
    if (live.deferred && this.#live === live) {
      this.#requestResponse(live);
    }
  }

  /** After a response's calls are all answered: ask for the next response. */
  #continue(live: Live, track: ResponseTrack): void {
    if (!track.done || track.pending > 0 || track.calls === 0 || track.continued) {
      return;
    }
    track.continued = true;
    this.#requestResponse(live);
  }

  /**
   * Asks for the next response, once. While another response is active
   * (server VAD started one during a tool call), or his turn's response
   * is about to start, the request waits for it to end, because the
   * server would refuse it. While Thomas speaks it is dropped.
   */
  #requestResponse(live: Live): void {
    if (live.userSpeaking) {
      // Server VAD answers Thomas's turn with a response that sees the
      // call outputs already sent, so asking now would talk over him.
      live.deferred = false;
      return;
    }
    if (live.awaitingTurn || [...live.responses.values()].some((track) => !track.done)) {
      live.deferred = true;
      return;
    }
    live.deferred = false;
    if (live.awaitingCreate) {
      // One response answers every call output already sent.
      return;
    }
    if (this.#capReached(live)) {
      this.#end(live, { state: "idle", muted: false, ended: "spend-cap" });
      return;
    }
    live.awaitingCreate = true;
    this.#send(live, { type: "response.create" });
  }

  /**
   * A server error after ready: a refused `response.create` waits for the
   * active response to end; any other error answers what was awaited (an
   * empty turn, a refused request), so nothing stays `thinking` for it.
   */
  #serverError(live: Live, code: string | undefined): void {
    if (code === CANCEL_NOT_ACTIVE) {
      return;
    }
    if (code === ACTIVE_RESPONSE) {
      live.awaitingCreate = false;
      live.deferred = true;
      return;
    }
    live.awaitingTurn = false;
    live.awaitingCreate = false;
  }

  #capReached(live: Live): boolean {
    const cap = this.#options.spendCapUsd;
    return cap !== undefined && live.spend.wouldPass(cap, CAPPED_MAX_OUTPUT_TOKENS);
  }

  /** Presentation from what is under way: playing, building, or neither. */
  #derive(live: Live): void {
    if (this.#live !== live || !live.ready) {
      return;
    }
    const speaking = [...live.outputs.values()].some((item) => !item.finished);
    const building =
      live.pendingCalls > 0 ||
      live.awaitingTurn ||
      live.awaitingCreate ||
      [...live.responses.values()].some((track) => !track.done);
    const state: VoiceStateName = speaking
      ? "speaking"
      : live.tools.gate?.confirming() === true
        ? "confirming"
        : building
          ? "thinking"
          : "listening";
    const readBack = live.tools.gate?.presentation();
    const selectedKey = readBack?.selectedKey ?? live.selectedKey;
    this.#set({
      state,
      muted: live.muted,
      ...(state === "thinking" && live.tool !== undefined ? { tool: live.tool } : {}),
      ...(live.startedAt === undefined
        ? {}
        : { startedAt: new Date(live.startedAt).toISOString() }),
      spentUsd: live.spend.usd,
      lines: [...live.lines],
      ...(selectedKey === undefined
        ? {}
        : { selectedKey, selectionVersion: live.selectionVersion }),
      ...(live.coverage === undefined ? {} : { coverage: live.coverage }),
      ...(readBack === undefined ? {} : { readBack }),
    });
  }

  #set(view: VoiceStateView): void {
    this.#view = view;
    const text = JSON.stringify(view);
    if (text !== this.#published) {
      this.#published = text;
      this.#options.sink.state(view);
    }
  }

  #touch(live: Live): void {
    live.lastActivity = this.#now();
  }

  /** Busy work holds the idle end off (§1): a tool, a skill run, a reply. */
  #busy(live: Live): boolean {
    return (
      live.pendingCalls > 0 ||
      live.tools.running() ||
      [...live.responses.values()].some((track) => !track.done) ||
      [...live.outputs.values()].some((item) => !item.finished)
    );
  }

  #armIdle(live: Live, delay: number): void {
    const idleMs = this.#options.idleMs ?? IDLE_END_MS;
    live.idleTimer = setTimeout(() => {
      if (this.#live !== live) {
        return;
      }
      if (this.#busy(live)) {
        this.#touch(live);
        this.#armIdle(live, idleMs);
        return;
      }
      const quiet = this.#now() - live.lastActivity;
      if (quiet >= idleMs) {
        this.#end(live, { state: "idle", muted: false, ended: "idle" });
      } else {
        this.#armIdle(live, idleMs - quiet);
      }
    }, delay);
  }

  #send(live: Live, event: ClientEvent): void {
    live.transport?.send(event);
  }

  #fail(live: Live, code: VoiceUnavailableCode): void {
    if (this.#live === live) {
      this.#end(live, { state: "unavailable", muted: false, code });
    }
  }

  /**
   * Ends the session: closes the socket, cancels a skill run, drops the
   * page's queued audio and every handle, caption and item.
   */
  #end(live: Live, view: VoiceStateView): void {
    if (this.#live !== live) {
      return;
    }
    this.#live = undefined;
    for (const timer of live.timers) {
      clearTimeout(timer);
    }
    clearTimeout(live.idleTimer);
    live.transport?.close();
    live.transport = undefined;
    live.tools.cancel();
    live.tools.gate?.end();
    live.outputs.clear();
    live.captions.clear();
    live.responses.clear();
    this.#options.sink.flush("end");
    this.#set({
      ...view,
      ...(live.ready ? { spentUsd: live.spend.usd } : {}),
    });
    live.settle?.();
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.byteLength; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return new Uint8Array(0);
  }
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
  return bytes;
}
