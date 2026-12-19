// Custom (tkstang/voice): ported from Switchboard src/renderer/voice/pcm.ts at 782442c.
/**
 * The voice audio arithmetic the worklets run (voice design §3, K3): the
 * session's format is PCM16 little-endian mono at 24 kHz both ways. Pure,
 * so it is tested under Node; the worklets only move buffers through it.
 */

export const VOICE_RATE = 24_000;
/** One microphone frame: 40 ms, inside the design's 20 to 40 ms. */
export const FRAME_MS = 40;
export const FRAME_SAMPLES = (VOICE_RATE * FRAME_MS) / 1000;
export const FRAME_BYTES = FRAME_SAMPLES * 2;

/** Float samples in [-1, 1] as PCM16 little-endian bytes, clamped. */
export function floatToPcm16(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(
      index * 2,
      sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff),
      true,
    );
  }
  return bytes;
}

/** PCM16 little-endian bytes as float samples; a trailing odd byte is dropped. */
export function pcm16ToFloat(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = new Float32Array(Math.floor(bytes.byteLength / 2));
  for (let index = 0; index < samples.length; index += 1) {
    const value = view.getInt16(index * 2, true);
    samples[index] = value < 0 ? value / 0x8000 : value / 0x7fff;
  }
  return samples;
}

/**
 * A streaming linear-interpolation resampler: chunks join without a seam,
 * because the last input sample and the fractional position carry over.
 * Speech only, so there is no anti-aliasing filter.
 */
export class Resampler {
  readonly #step: number;
  /** Where the next output sample falls, in the next chunk's indices. */
  #position = 0;
  /** The previous chunk's last sample, at index -1. */
  #last = 0;

  constructor(from: number, to: number) {
    this.#step = from / to;
  }

  process(input: Float32Array): Float32Array {
    if (input.length === 0) {
      return new Float32Array(0);
    }
    const out: number[] = [];
    const end = input.length - 1;
    while (this.#position <= end) {
      const index = Math.floor(this.#position);
      const fraction = this.#position - index;
      const a = index < 0 ? this.#last : (input[index] ?? 0);
      const b = index + 1 > end ? a : (input[index + 1] ?? a);
      out.push(a + (b - a) * fraction);
      this.#position += this.#step;
    }
    this.#position -= input.length;
    this.#last = input[end] ?? 0;
    return Float32Array.from(out);
  }
}

/** Gathers 24 kHz samples into whole {@link FRAME_BYTES} PCM16 frames. */
export class Framer {
  readonly #buffer = new Float32Array(FRAME_SAMPLES);
  #filled = 0;

  push(samples: Float32Array): Uint8Array[] {
    const frames: Uint8Array[] = [];
    let at = 0;
    while (at < samples.length) {
      const take = Math.min(FRAME_SAMPLES - this.#filled, samples.length - at);
      this.#buffer.set(samples.subarray(at, at + take), this.#filled);
      this.#filled += take;
      at += take;
      if (this.#filled === FRAME_SAMPLES) {
        frames.push(floatToPcm16(this.#buffer));
        this.#filled = 0;
      }
    }
    return frames;
  }
}

/** What the playback worklet reports for one audio item (`voice.played`). */
export interface PlayedReport {
  readonly id: string;
  readonly ms: number;
  readonly drained: boolean;
}

interface Segment {
  readonly id: string;
  readonly samples: Float32Array;
  offset: number;
}

interface Progress {
  played: number;
  /** Segments of this item still in the queue. */
  queued: number;
  drained: boolean;
  changed: boolean;
}

/**
 * The reply's playback queue at the device rate. It tracks each audio item's played position and
 * whether it drained: an item drains when its last queued segment plays out, even while a later
 * item is still queued behind it.
 */
export class PlaybackQueue {
  readonly #rate: number;
  readonly #segments: Segment[] = [];
  readonly #resamplers = new Map<string, Resampler>();
  readonly #progress = new Map<string, Progress>();

  constructor(outputRate: number) {
    this.#rate = outputRate;
  }

  enqueue(id: string, pcm: Uint8Array): void {
    let resampler = this.#resamplers.get(id);
    if (resampler === undefined) {
      resampler = new Resampler(VOICE_RATE, this.#rate);
      this.#resamplers.set(id, resampler);
    }
    const samples = resampler.process(pcm16ToFloat(pcm));
    if (samples.length === 0) {
      return;
    }
    this.#segments.push({ id, samples, offset: 0 });
    const progress = this.#progress.get(id);
    if (progress === undefined) {
      this.#progress.set(id, {
        played: 0,
        queued: 1,
        drained: false,
        changed: true,
      });
    } else {
      progress.queued += 1;
      progress.drained = false;
    }
  }

  /** Fills `out` with the next samples, silence once the queue is empty. */
  pull(out: Float32Array): void {
    let at = 0;
    while (at < out.length) {
      const segment = this.#segments[0];
      if (segment === undefined) {
        out.fill(0, at);
        return;
      }
      const take = Math.min(out.length - at, segment.samples.length - segment.offset);
      out.set(segment.samples.subarray(segment.offset, segment.offset + take), at);
      segment.offset += take;
      at += take;
      const progress = this.#progress.get(segment.id);
      if (progress !== undefined) {
        progress.played += take;
        progress.changed = true;
      }
      if (segment.offset === segment.samples.length) {
        this.#segments.shift();
        if (progress !== undefined) {
          progress.queued -= 1;
          if (progress.queued === 0) {
            progress.drained = true;
          }
        }
      }
    }
  }

  /** Drops everything queued (a barge-in, or the session ended). */
  flush(): void {
    this.#segments.length = 0;
    this.#resamplers.clear();
    this.#progress.clear();
  }

  /** Whether an item drained since the last {@link reports}: report now. */
  drainPending(): boolean {
    for (const progress of this.#progress.values()) {
      if (progress.changed && progress.drained) {
        return true;
      }
    }
    return false;
  }

  /** The items whose position moved since the last call. */
  reports(): PlayedReport[] {
    const reports: PlayedReport[] = [];
    for (const [id, progress] of this.#progress) {
      if (progress.changed) {
        progress.changed = false;
        reports.push({
          id,
          ms: (progress.played / this.#rate) * 1000,
          drained: progress.drained,
        });
      }
    }
    return reports;
  }
}
