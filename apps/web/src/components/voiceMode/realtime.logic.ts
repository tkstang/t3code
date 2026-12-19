// Custom (tkstang/voice): ported from Switchboard src/core/voice/realtime.ts at 782442c.
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * The OpenAI Realtime protocol as the GA API documents it: `session.update` and the server events
 * the session reads. The page's socket (`realtimeSocket.ts`) carries it; tests use a scripted one.
 */

export const REALTIME_URL = "wss://api.openai.com/v1/realtime";
export const REALTIME_MODELS = ["gpt-realtime-2.1", "gpt-realtime-2.1-mini"] as const;
export type RealtimeModel = (typeof REALTIME_MODELS)[number];
export const DEFAULT_REALTIME_MODEL: RealtimeModel = "gpt-realtime-2.1";
/** PCM16 little-endian mono at 24 kHz, both ways (note §2, K3). */
export const AUDIO_RATE = 24_000;
/** Bytes of PCM16 audio per millisecond at {@link AUDIO_RATE}. */
export const AUDIO_BYTES_PER_MS = (AUDIO_RATE * 2) / 1000;
export const TRANSCRIBE_MODEL = "gpt-transcribe";
/** Switchboard-defined: a GA voice the note lists. */
export const DEFAULT_VOICE = "marin";

/** A function tool as GA `session.update` takes it: flat, no `function` wrapper. */
export interface RealtimeTool {
  readonly type: "function";
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface ServerVad {
  readonly type: "server_vad";
  readonly threshold: number;
  readonly prefix_padding_ms: number;
  readonly silence_duration_ms: number;
  readonly create_response: boolean;
  readonly interrupt_response: boolean;
}

/** The note's server VAD defaults (§2). */
export const SERVER_VAD: ServerVad = {
  type: "server_vad",
  threshold: 0.5,
  prefix_padding_ms: 300,
  silence_duration_ms: 500,
  create_response: true,
  interrupt_response: true,
};

export type ClientEvent =
  | {
      readonly type: "session.update";
      readonly session: Readonly<Record<string, unknown>>;
    }
  | { readonly type: "input_audio_buffer.append"; readonly audio: string }
  | { readonly type: "input_audio_buffer.commit" }
  | { readonly type: "input_audio_buffer.clear" }
  | {
      readonly type: "conversation.item.create";
      readonly item:
        | {
            readonly type: "message";
            /** `system`: the core's notes to the model (§8), never Thomas's words. */
            readonly role: "user" | "system";
            readonly content: readonly {
              readonly type: "input_text";
              readonly text: string;
            }[];
          }
        | {
            readonly type: "function_call_output";
            readonly call_id: string;
            readonly output: string;
          };
    }
  | {
      readonly type: "response.create";
      readonly response?: Readonly<Record<string, unknown>>;
    }
  | { readonly type: "response.cancel" }
  | {
      readonly type: "conversation.item.truncate";
      readonly item_id: string;
      readonly content_index: number;
      readonly audio_end_ms: number;
    };

export interface SessionSettings {
  /** Written by the core (§4), never by the model. */
  readonly instructions: string;
  readonly tools: readonly RealtimeTool[];
  /** Server VAD, or `null` for push-to-talk (commit and respond explicitly). */
  readonly turnDetection: ServerVad | null;
  readonly voice?: string;
  /** 1 to 4096; set for capped sessions so a response's cost is bounded. */
  readonly maxOutputTokens?: number;
}

/**
 * `session.update` in the GA shape (note §2): audio in and out as
 * `audio/pcm` at 24 kHz, input transcription with `gpt-transcribe`,
 * tracing off, function tools flat, audio output only (which carries its
 * own transcript).
 */
export function sessionUpdate(settings: SessionSettings): ClientEvent {
  return {
    type: "session.update",
    session: {
      type: "realtime",
      output_modalities: ["audio"],
      instructions: settings.instructions,
      audio: {
        input: {
          format: { type: "audio/pcm", rate: AUDIO_RATE },
          transcription: { model: TRANSCRIBE_MODEL, language: "en" },
          turn_detection: settings.turnDetection,
        },
        output: {
          format: { type: "audio/pcm", rate: AUDIO_RATE },
          voice: settings.voice ?? DEFAULT_VOICE,
        },
      },
      tools: settings.tools,
      tool_choice: "auto",
      tracing: null,
      ...(settings.maxOutputTokens === undefined
        ? {}
        : { max_output_tokens: settings.maxOutputTokens }),
    },
  };
}

/**
 * OpenAI sends `null` for many absent fields; a field read as optional
 * accepts both.
 */
const opt = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));

/** `response.done.response.usage` (note §6). */
export const ResponseUsageWire = Schema.Struct({
  total_tokens: opt(Schema.Number),
  input_tokens: opt(Schema.Number),
  output_tokens: opt(Schema.Number),
  input_token_details: opt(
    Schema.Struct({
      text_tokens: opt(Schema.Number),
      audio_tokens: opt(Schema.Number),
      image_tokens: opt(Schema.Number),
      cached_tokens: opt(Schema.Number),
      cached_tokens_details: opt(
        Schema.Struct({
          text_tokens: opt(Schema.Number),
          audio_tokens: opt(Schema.Number),
          image_tokens: opt(Schema.Number),
        }),
      ),
    }),
  ),
  output_token_details: opt(
    Schema.Struct({
      text_tokens: opt(Schema.Number),
      audio_tokens: opt(Schema.Number),
    }),
  ),
});
export type ResponseUsage = typeof ResponseUsageWire.Type;

/**
 * Transcription usage (note §6): tokens, or `{ type: "duration", seconds }`
 * for `gpt-transcribe`. The token form's fields beyond the counts aren't
 * documented in the note, so only the counts are read.
 */
export const TranscriptionUsageWire = Schema.Struct({
  type: Schema.String,
  seconds: opt(Schema.Number),
  input_tokens: opt(Schema.Number),
  output_tokens: opt(Schema.Number),
  total_tokens: opt(Schema.Number),
});
export type TranscriptionUsage = typeof TranscriptionUsageWire.Type;

const SessionWire = Schema.Struct({
  id: opt(Schema.String),
  model: opt(Schema.String),
  output_modalities: opt(Schema.Array(Schema.String)),
});

const ResponseIds = {
  response_id: Schema.String,
  item_id: Schema.String,
  output_index: opt(Schema.Number),
  content_index: opt(Schema.Number),
};

/** Each server event the core reads, by type (note §3). */
export const SERVER_EVENTS = {
  "session.created": Schema.Struct({
    type: Schema.Literal("session.created"),
    session: SessionWire,
  }),
  "session.updated": Schema.Struct({
    type: Schema.Literal("session.updated"),
    session: SessionWire,
  }),
  "input_audio_buffer.speech_started": Schema.Struct({
    type: Schema.Literal("input_audio_buffer.speech_started"),
    item_id: Schema.String,
    audio_start_ms: opt(Schema.Number),
  }),
  "input_audio_buffer.speech_stopped": Schema.Struct({
    type: Schema.Literal("input_audio_buffer.speech_stopped"),
    item_id: Schema.String,
    audio_end_ms: opt(Schema.Number),
  }),
  "conversation.item.input_audio_transcription.delta": Schema.Struct({
    type: Schema.Literal("conversation.item.input_audio_transcription.delta"),
    item_id: Schema.String,
    content_index: opt(Schema.Number),
    delta: Schema.String,
  }),
  "conversation.item.input_audio_transcription.completed": Schema.Struct({
    type: Schema.Literal("conversation.item.input_audio_transcription.completed"),
    item_id: Schema.String,
    content_index: opt(Schema.Number),
    transcript: Schema.String,
    usage: opt(TranscriptionUsageWire),
  }),
  "conversation.item.input_audio_transcription.failed": Schema.Struct({
    type: Schema.Literal("conversation.item.input_audio_transcription.failed"),
    item_id: opt(Schema.String),
  }),
  "response.output_audio.delta": Schema.Struct({
    type: Schema.Literal("response.output_audio.delta"),
    ...ResponseIds,
    delta: Schema.String,
  }),
  "response.output_audio.done": Schema.Struct({
    type: Schema.Literal("response.output_audio.done"),
    ...ResponseIds,
  }),
  "response.output_audio_transcript.delta": Schema.Struct({
    type: Schema.Literal("response.output_audio_transcript.delta"),
    ...ResponseIds,
    delta: Schema.String,
  }),
  "response.output_audio_transcript.done": Schema.Struct({
    type: Schema.Literal("response.output_audio_transcript.done"),
    ...ResponseIds,
    transcript: Schema.String,
  }),
  "response.function_call_arguments.done": Schema.Struct({
    type: Schema.Literal("response.function_call_arguments.done"),
    response_id: Schema.String,
    item_id: opt(Schema.String),
    output_index: opt(Schema.Number),
    call_id: Schema.String,
    name: Schema.String,
    arguments: Schema.String,
  }),
  "response.created": Schema.Struct({
    type: Schema.Literal("response.created"),
    response: Schema.Struct({
      id: opt(Schema.String),
      status: opt(Schema.String),
    }),
  }),
  "response.done": Schema.Struct({
    type: Schema.Literal("response.done"),
    response: Schema.Struct({
      id: opt(Schema.String),
      status: opt(Schema.String),
      usage: opt(ResponseUsageWire),
    }),
  }),
  error: Schema.Struct({
    type: Schema.Literal("error"),
    error: Schema.Struct({
      type: opt(Schema.String),
      code: opt(Schema.String),
      param: opt(Schema.String),
      event_id: opt(Schema.String),
    }),
  }),
  "rate_limits.updated": Schema.Struct({
    type: Schema.Literal("rate_limits.updated"),
    rate_limits: Schema.Array(
      Schema.Struct({
        name: opt(Schema.String),
        limit: opt(Schema.Number),
        remaining: opt(Schema.Number),
        reset_seconds: opt(Schema.Number),
      }),
    ),
  }),
} as const;

export type ServerEventType = keyof typeof SERVER_EVENTS;
export type ServerEvent = {
  [K in ServerEventType]: (typeof SERVER_EVENTS)[K]["Type"];
}[ServerEventType];

export type DecodedServerEvent =
  | { readonly ok: true; readonly event: ServerEvent }
  /**
   * `unknown-type`: an event the core doesn't read (tolerated);
   * `malformed`: a known type whose fields don't fit, or not an event.
   */
  | {
      readonly ok: false;
      readonly reason: "unknown-type" | "malformed";
      readonly type?: string;
    };

const DECODERS = new Map<string, (value: unknown) => Option.Option<unknown>>(
  Object.entries(SERVER_EVENTS).map(([type, schema]) => [
    type,
    Schema.decodeUnknownOption(schema as Schema.Decoder<unknown>),
  ]),
);

/**
 * One parsed server frame as a known event. Unknown types and extra fields
 * are tolerated (Effect Schema drops extra fields); `error.message` is
 * never read, so no server text reaches a diagnostic.
 */
export function decodeServerEvent(value: unknown): DecodedServerEvent {
  if (
    typeof value !== "object" ||
    value === null ||
    typeof (value as { type?: unknown }).type !== "string"
  ) {
    return { ok: false, reason: "malformed" };
  }
  const type = (value as { type: string }).type;
  const decode = DECODERS.get(type);
  if (decode === undefined) {
    return { ok: false, reason: "unknown-type", type };
  }
  const decoded = decode(value);
  return Option.isSome(decoded)
    ? { ok: true, event: decoded.value as ServerEvent }
    : { ok: false, reason: "malformed", type };
}

/** One open Realtime connection. */
export interface RealtimeTransport {
  send(event: ClientEvent): void;
  /** Closes the socket; no `closed` callback follows a local close. */
  close(): void;
}

export interface TransportHandlers {
  /** One parsed JSON frame; frames that aren't JSON are dropped. */
  event(value: unknown): void;
  /** The socket closed or failed without a local `close()`. */
  closed(): void;
}

export type ConnectFailure = {
  readonly ok: false;
  readonly code: "voice-socket-failed";
  /** The HTTP status of a refused upgrade (401 for a bad key), if any. */
  readonly status?: number;
};

export type ConnectResult =
  | { readonly ok: true; readonly transport: RealtimeTransport }
  | ConnectFailure;

export interface ConnectOptions {
  readonly model: string;
  /** The short-lived key; used for the upgrade's subprotocol and then dropped. */
  readonly apiKey: string;
}

export type ConnectRealtime = (
  options: ConnectOptions,
  handlers: TransportHandlers,
) => Promise<ConnectResult>;
