import { describe, expect, it } from "vite-plus/test";

import {
  FRAME_BYTES,
  FRAME_SAMPLES,
  floatToPcm16,
  Framer,
  PlaybackQueue,
  pcm16ToFloat,
  Resampler,
} from "./pcm.logic";

// The worklets' arithmetic (voice design §3, K3): pure, under Node.

describe("PCM16 conversion", () => {
  it("writes clamped little-endian PCM16 and reads it back", () => {
    const bytes = floatToPcm16(Float32Array.from([0, 1, -1, 0.5, 2, -2]));
    expect([...bytes]).toEqual([
      0x00, 0x00, 0xff, 0x7f, 0x00, 0x80, 0x00, 0x40, 0xff, 0x7f, 0x00, 0x80,
    ]);
    const back = pcm16ToFloat(bytes);
    expect([...back].map((value) => Number(value.toFixed(3)))).toEqual([0, 1, -1, 0.5, 1, -1]);
    // A trailing odd byte is dropped; a view at an offset reads its own bytes.
    expect(pcm16ToFloat(new Uint8Array([0xff, 0x7f, 0x01]))).toHaveLength(1);
    const offset = new Uint8Array([9, 0x00, 0x80]).subarray(1);
    expect([...pcm16ToFloat(offset)]).toEqual([-1]);
  });
});

describe("Resampler", () => {
  const ramp = (length: number, from = 0) =>
    Float32Array.from({ length }, (_, index) => (from + index) / 1000);

  it("halves 48 kHz to 24 kHz across chunks without a seam", () => {
    const resampler = new Resampler(48_000, 24_000);
    const chunks = [ramp(128), ramp(128, 128), ramp(128, 256)];
    const out = chunks.flatMap((chunk) => [...resampler.process(chunk)]);
    expect(out).toHaveLength(192);
    out.forEach((value, index) => expect(value).toBeCloseTo((index * 2) / 1000, 6));
  });

  it("interpolates 24 kHz up to 44.1 kHz smoothly across chunks", () => {
    const resampler = new Resampler(24_000, 44_100);
    const out = [...resampler.process(ramp(100)), ...resampler.process(ramp(100, 100))];
    // About 200 × 44.1 / 24 samples, each on the ramp.
    expect(out.length).toBeGreaterThanOrEqual(366);
    expect(out.length).toBeLessThanOrEqual(368);
    const step = 24_000 / 44_100;
    out.forEach((value, index) => expect(value).toBeCloseTo((index * step) / 1000, 6));
  });
});

describe("Framer", () => {
  it("gives whole 40 ms frames of 1,920 bytes and carries the rest", () => {
    expect(FRAME_SAMPLES).toBe(960);
    expect(FRAME_BYTES).toBe(1_920);
    const framer = new Framer();
    expect(framer.push(new Float32Array(500))).toEqual([]);
    const frames = framer.push(new Float32Array(1_500).fill(0.5));
    expect(frames.map((frame) => frame.byteLength)).toEqual([1_920, 1_920]);
    // The first frame starts with the 500 silent samples.
    expect(pcm16ToFloat(frames[0] as Uint8Array)[499]).toBe(0);
    expect(pcm16ToFloat(frames[0] as Uint8Array)[500]).toBeCloseTo(0.5, 3);
    // 2,000 in, 1,920 out: 80 carried.
    expect(framer.push(new Float32Array(879))).toEqual([]);
    expect(framer.push(new Float32Array(1))).toHaveLength(1);
  });
});

describe("PlaybackQueue", () => {
  /** `ms` of a constant 24 kHz tone, as PCM16. */
  const pcm = (ms: number, value = 0.25) => floatToPcm16(new Float32Array(ms * 24).fill(value));

  it("plays items in order at the device rate, then silence", () => {
    const queue = new PlaybackQueue(48_000);
    queue.enqueue("a1", pcm(10, 0.25));
    queue.enqueue("a2", pcm(10, -0.25));
    const out = new Float32Array(1_000);
    queue.pull(out);
    expect(out[10]).toBeCloseTo(0.25, 3);
    expect(out[700]).toBeCloseTo(-0.25, 3);
    expect(out[999]).toBe(0);
  });

  it("reports each item’s played ms, and drained once the queue runs dry", () => {
    const queue = new PlaybackQueue(48_000);
    queue.enqueue("a1", pcm(100));
    queue.pull(new Float32Array(2_400));
    expect(queue.drainPending()).toBe(false);
    expect(queue.reports()).toEqual([{ id: "a1", ms: 50, drained: false }]);
    expect(queue.reports()).toEqual([]);
    queue.pull(new Float32Array(4_800));
    expect(queue.drainPending()).toBe(true);
    const [report] = queue.reports();
    expect(report?.drained).toBe(true);
    expect(report?.ms).toBeCloseTo(100, 0);
    // More audio for the item clears drained until it plays out again.
    queue.enqueue("a1", pcm(20));
    queue.pull(new Float32Array(128));
    expect(queue.reports()[0]?.drained).toBe(false);
  });

  it("drains each item when its own audio has played, with the next queued behind it (p11 r1 B1)", () => {
    const queue = new PlaybackQueue(24_000);
    // Commentary, then the answer, queued together before either plays.
    queue.enqueue("a1", pcm(50));
    queue.enqueue("a2", pcm(50));
    queue.pull(new Float32Array(50 * 24));
    expect(queue.drainPending()).toBe(true);
    expect(queue.reports()).toEqual([
      { id: "a1", ms: 50, drained: true },
      { id: "a2", ms: 0, drained: false },
    ]);
    queue.pull(new Float32Array(25 * 24));
    expect(queue.reports()).toEqual([{ id: "a2", ms: 25, drained: false }]);
    queue.pull(new Float32Array(25 * 24));
    expect(queue.reports()).toEqual([{ id: "a2", ms: 50, drained: true }]);
  });

  it("drops everything on a flush", () => {
    const queue = new PlaybackQueue(24_000);
    queue.enqueue("a1", pcm(100));
    queue.pull(new Float32Array(240));
    queue.flush();
    const out = new Float32Array(240).fill(1);
    queue.pull(out);
    expect([...out].every((value) => value === 0)).toBe(true);
    expect(queue.reports()).toEqual([]);
  });
});
