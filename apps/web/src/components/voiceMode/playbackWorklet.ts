// Custom (tkstang/voice): ported from Switchboard src/renderer/voice/playback.worklet.ts at 782442c.
import { PlaybackQueue } from "./pcm.logic";

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

/**
 * Queues 24 kHz PCM16 frames by audio item, plays them at the device rate, drops the queue on a
 * flush, and reports each item's played position about every 100 ms, and at once when the queue
 * runs dry: the evidence the confirmation gate arms on.
 */
const REPORT_EVERY_MS = 100;

type PlaybackMessage =
  | { readonly type: "enqueue"; readonly id: string; readonly audio: Uint8Array }
  | { readonly type: "flush" };

class VoicePlaybackProcessor extends AudioWorkletProcessor {
  private readonly queue = new PlaybackQueue(sampleRate);
  private sinceReport = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<PlaybackMessage>) => {
      const message = event.data;
      if (message.type === "enqueue") this.queue.enqueue(message.id, message.audio);
      else if (message.type === "flush") this.queue.flush();
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const channel = outputs[0]?.[0];
    if (channel === undefined) return true;
    this.queue.pull(channel);
    let peak = 0;
    for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
    this.sinceReport += (channel.length / sampleRate) * 1000;
    if (this.sinceReport >= REPORT_EVERY_MS || this.queue.drainPending()) {
      this.sinceReport = 0;
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
      this.port.postMessage({ type: "level", level: peak });
      for (const report of this.queue.reports())
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
        this.port.postMessage(report);
    }
    return true;
  }
}

registerProcessor("t3-voice-mode-playback", VoicePlaybackProcessor);
