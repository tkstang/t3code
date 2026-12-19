// Custom (tkstang/voice): voice mode's microphone worklet. See fork/features/voice.md.
import { PcmResampler } from "../../speech/pcmResampler";
import { Framer, VOICE_RATE } from "./pcm.logic";

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

/**
 * The first input channel at 24 kHz, posted as 40 ms PCM16 frames with their buffers moved, each
 * stamped with the audio clock (ms) at the end of the block it completed in.
 */
class VoiceCaptureProcessor extends AudioWorkletProcessor {
  private readonly resampler = new PcmResampler(sampleRate, VOICE_RATE);
  private readonly framer = new Framer();
  private blockEndMs = 0;
  private readonly emit = (output: Float32Array, count: number) => {
    for (const frame of this.framer.push(output.subarray(0, count)))
      this.port.postMessage({ pcm: frame, endMs: this.blockEndMs }, [frame.buffer]);
  };

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (channel === undefined || channel.length === 0) return true;
    this.blockEndMs = ((currentFrame + channel.length) / sampleRate) * 1000;
    this.resampler.pushInto(channel, this.emit);
    return true;
  }
}

registerProcessor("t3-voice-mode-capture", VoiceCaptureProcessor);
