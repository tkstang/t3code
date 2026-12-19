// Custom (tkstang/voice): ported from Switchboard src/core/voice/spend.ts at 782442c.
import type { RealtimeModel, ResponseUsage, TranscriptionUsage } from "./realtime.logic";

/**
 * A voice session's spend: every response's and transcription's usage, priced from OpenAI's table
 * as Switchboard read it on 2026-10-31. Usage arrives after the fact, so a cap also estimates the
 * next response before asking for it.
 */

/** USD per 1M tokens. */
export interface TokenRates {
  readonly input: number;
  readonly cached: number;
  readonly output: number;
}

export interface ModelPrices {
  readonly audio: TokenRates;
  readonly text: TokenRates;
}

export const REALTIME_PRICES: Readonly<Record<RealtimeModel, ModelPrices>> = {
  "gpt-realtime-2.1": {
    audio: { input: 32, cached: 0.4, output: 64 },
    text: { input: 4, cached: 0.4, output: 24 },
  },
  "gpt-realtime-2.1-mini": {
    audio: { input: 10, cached: 0.3, output: 20 },
    text: { input: 0.6, cached: 0.06, output: 2.4 },
  },
};

/** `gpt-transcribe`, billed by duration. */
export const TRANSCRIBE_USD_PER_MINUTE = 0.0045;

/**
 * Switchboard-defined headroom for the next turn's new input, in tokens,
 * priced as uncached audio (about 100 s of speech).
 */
export const NEXT_TURN_INPUT_TOKENS = 2_000;

const PER_TOKEN = 1 / 1_000_000;

export class SpendMeter {
  readonly #prices: ModelPrices;
  #usd = 0;
  #responses = 0;
  #transcriptions = 0;
  /** The last response's input plus output: the next one's context. */
  #context = 0;

  /** An unknown model is priced as `gpt-realtime-2.1`, the dearer. */
  constructor(model: string) {
    this.#prices = REALTIME_PRICES[model as RealtimeModel] ?? REALTIME_PRICES["gpt-realtime-2.1"];
  }

  /** USD so far. */
  get usd(): number {
    return this.#usd;
  }

  get counts(): {
    readonly responses: number;
    readonly transcriptions: number;
  } {
    return {
      responses: this.#responses,
      transcriptions: this.#transcriptions,
    };
  }

  /** One `response.done`'s usage. */
  addResponse(usage: ResponseUsage | undefined): void {
    this.#responses += 1;
    if (usage === undefined || usage === null) {
      return;
    }
    const { audio, text } = this.#prices;
    const inputs = usage.input_token_details;
    let cost = 0;
    if (inputs === undefined || inputs === null) {
      // No split: every input token as uncached audio, the dearest.
      cost += (usage.input_tokens ?? 0) * audio.input;
    } else {
      const textIn = inputs.text_tokens ?? 0;
      const audioIn = inputs.audio_tokens ?? 0;
      const imageIn = inputs.image_tokens ?? 0;
      const cached = inputs.cached_tokens ?? 0;
      const details = inputs.cached_tokens_details;
      // Cached tokens are counted inside input (note §6). Without their
      // split, take them from text first, so audio keeps its full price.
      const cachedText =
        details === undefined || details === null
          ? Math.min(cached, textIn)
          : (details.text_tokens ?? 0);
      const cachedAudio =
        details === undefined || details === null
          ? Math.min(cached - cachedText, audioIn)
          : (details.audio_tokens ?? 0);
      cost +=
        Math.max(0, textIn - cachedText) * text.input +
        cachedText * text.cached +
        Math.max(0, audioIn - cachedAudio) * audio.input +
        cachedAudio * audio.cached +
        // Voice sends no images; priced as text if any appear.
        imageIn * text.input;
    }
    const outputs = usage.output_token_details;
    cost +=
      outputs === undefined || outputs === null
        ? (usage.output_tokens ?? 0) * audio.output
        : (outputs.text_tokens ?? 0) * text.output + (outputs.audio_tokens ?? 0) * audio.output;
    this.#usd += cost * PER_TOKEN;
    this.#context = (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0);
  }

  /**
   * One input transcription's usage. `gpt-transcribe` reports a duration.
   * The note doesn't price the token form, so tokens are priced as the
   * session model's uncached audio input, which is far dearer than any
   * transcription rate (Switchboard-defined, conservative).
   */
  addTranscription(usage: TranscriptionUsage | undefined): void {
    this.#transcriptions += 1;
    if (usage === undefined || usage === null) {
      return;
    }
    if (usage.type === "duration") {
      this.#usd += ((usage.seconds ?? 0) / 60) * TRANSCRIBE_USD_PER_MINUTE;
      return;
    }
    const tokens = usage.total_tokens ?? (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0);
    this.#usd += tokens * this.#prices.audio.input * PER_TOKEN;
  }

  /**
   * A conservative cost for the next response: the last context plus
   * {@link NEXT_TURN_INPUT_TOKENS}, all as uncached audio input, and
   * `maxOutputTokens` of audio output.
   */
  estimateNext(maxOutputTokens: number): number {
    const { audio } = this.#prices;
    return (
      ((this.#context + NEXT_TURN_INPUT_TOKENS) * audio.input + maxOutputTokens * audio.output) *
      PER_TOKEN
    );
  }

  /** Whether spend so far plus the next response's estimate passes `cap`. */
  wouldPass(cap: number, maxOutputTokens: number): boolean {
    return this.#usd + this.estimateNext(maxOutputTokens) > cap;
  }
}
