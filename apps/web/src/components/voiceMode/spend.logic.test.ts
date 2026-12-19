import { describe, expect, it } from "vite-plus/test";

import {
  NEXT_TURN_INPUT_TOKENS,
  REALTIME_PRICES,
  SpendMeter,
  TRANSCRIBE_USD_PER_MINUTE,
} from "./spend.logic";

describe("SpendMeter (K7)", () => {
  it("pins the research note prices", () => {
    expect(REALTIME_PRICES).toEqual({
      "gpt-realtime-2.1": {
        audio: { input: 32, cached: 0.4, output: 64 },
        text: { input: 4, cached: 0.4, output: 24 },
      },
      "gpt-realtime-2.1-mini": {
        audio: { input: 10, cached: 0.3, output: 20 },
        text: { input: 0.6, cached: 0.06, output: 2.4 },
      },
    });
    expect(TRANSCRIBE_USD_PER_MINUTE).toBe(0.0045);
  });

  it("prices a response by kind, with cached tokens counted inside input", () => {
    const meter = new SpendMeter("gpt-realtime-2.1");
    meter.addResponse({
      input_tokens: 1_000_000 + 2_000_000,
      output_tokens: 3_000_000,
      input_token_details: {
        text_tokens: 1_000_000,
        audio_tokens: 2_000_000,
        cached_tokens: 1_500_000,
        cached_tokens_details: {
          text_tokens: 500_000,
          audio_tokens: 1_000_000,
        },
      },
      output_token_details: { text_tokens: 1_000_000, audio_tokens: 2_000_000 },
    });
    // Text in: 0.5M at 4 + 0.5M cached at 0.40. Audio in: 1M at 32 + 1M
    // cached at 0.40. Out: 1M text at 24 + 2M audio at 64.
    expect(meter.usd).toBeCloseTo(2 + 0.2 + 32 + 0.4 + 24 + 128, 6);
    expect(meter.counts).toEqual({ responses: 1, transcriptions: 0 });
  });

  it("takes cached tokens from text first when their split is missing", () => {
    const meter = new SpendMeter("gpt-realtime-2.1-mini");
    meter.addResponse({
      input_tokens: 2_000_000,
      input_token_details: {
        text_tokens: 1_000_000,
        audio_tokens: 1_000_000,
        cached_tokens: 1_500_000,
      },
    });
    // Text all cached (0.06), audio 0.5M cached (0.30) and 0.5M at 10.
    expect(meter.usd).toBeCloseTo(0.06 + 0.15 + 5, 6);
  });

  it("prices input and output without a split as audio, the dearest", () => {
    const meter = new SpendMeter("some-future-model");
    meter.addResponse({ input_tokens: 1_000_000, output_tokens: 1_000_000 });
    expect(meter.usd).toBeCloseTo(32 + 64, 6);
    meter.addResponse(undefined);
    expect(meter.counts.responses).toBe(2);
  });

  it("adds transcription by duration, and tokens conservatively", () => {
    const meter = new SpendMeter("gpt-realtime-2.1");
    meter.addTranscription({ type: "duration", seconds: 120 });
    expect(meter.usd).toBeCloseTo(0.009, 9);
    meter.addTranscription({ type: "tokens", total_tokens: 1_000_000 });
    expect(meter.usd).toBeCloseTo(0.009 + 32, 6);
    expect(meter.counts.transcriptions).toBe(2);
  });

  it("estimates the next response from the last context, and refuses one that would pass a cap", () => {
    const meter = new SpendMeter("gpt-realtime-2.1");
    expect(meter.estimateNext(1_000)).toBeCloseTo(
      (NEXT_TURN_INPUT_TOKENS * 32 + 1_000 * 64) / 1_000_000,
      9,
    );
    meter.addResponse({ input_tokens: 3_000, output_tokens: 1_000 });
    const estimate = ((4_000 + NEXT_TURN_INPUT_TOKENS) * 32 + 1_000 * 64) / 1e6;
    expect(meter.estimateNext(1_000)).toBeCloseTo(estimate, 9);
    const spent = meter.usd;
    expect(meter.wouldPass(spent + estimate + 0.0001, 1_000)).toBe(false);
    expect(meter.wouldPass(spent + estimate - 0.0001, 1_000)).toBe(true);
  });
});
