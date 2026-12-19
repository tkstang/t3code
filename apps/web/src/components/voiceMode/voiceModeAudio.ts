// Custom (tkstang/voice): voice mode's microphone and playback, ported from Switchboard
// src/renderer/voice/audio.ts at 782442c. See fork/features/voice.md.
import { chooseRecordingMicrophone } from "../../speech/browserMicrophones";
import { requestMicrophone } from "../../speech/requestMicrophone";
import captureUrl from "./captureWorklet.ts?worker&url";
import type { PlayedReport } from "./pcm.logic";
import playbackUrl from "./playbackWorklet.ts?worker&url";
import { voiceClock } from "./voiceClock";

/**
 * Latency margins that only make the confirmation guard stricter: the microphone's latency when
 * the track doesn't report one, and slack added to reported input and output latencies.
 */
const DEFAULT_INPUT_LATENCY_MS = 150;
const INPUT_SLACK_MS = 20;
const OUTPUT_SLACK_MS = 30;
const MAX_LATENCY_MS = 1_000;

export interface VoiceAudio {
  stop(): Promise<void>;
  mute(muted: boolean): void;
  /** Queues one reply frame (PCM16 24 kHz) under its audio item. */
  play(id: string, audio: Uint8Array): void;
  /** Drops queued playback: a barge-in, or the session ended. */
  flush(): void;
}

interface AudioOptions {
  readonly signal: AbortSignal;
  /**
   * Each 40 ms microphone frame, PCM16 LE mono 24 kHz, with when its last sample was captured
   * (epoch ms, from the audio clock, so a busy main thread can't make it look later).
   */
  readonly frame: (pcm: Uint8Array, capturedAt: number) => void;
  readonly played: (report: PlayedReport) => void;
  readonly level?: (value: number, source: "input" | "output") => void;
}

const PROCESSING: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/** Opens the microphone (the chosen one, as dictation uses) and both worklets. */
export async function startVoiceAudio(options: AudioOptions): Promise<VoiceAudio> {
  const { signal } = options;
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let stopped = false;
  let muted = false;
  const offs: (() => void)[] = [];
  const release = async () => {
    if (stopped) return;
    stopped = true;
    for (const off of offs.splice(0)) off();
    for (const track of stream?.getTracks() ?? []) track.stop();
    await context?.close().catch(() => undefined);
  };
  const onAbort = () => void release();
  signal.addEventListener("abort", onAbort, { once: true });
  offs.push(() => signal.removeEventListener("abort", onAbort));
  try {
    signal.throwIfAborted();
    stream = await requestMicrophone(await chooseRecordingMicrophone(), signal, PROCESSING);
    signal.throwIfAborted();
    const audio = new AudioContext();
    context = audio;
    await audio.audioWorklet.addModule(captureUrl);
    await audio.audioWorklet.addModule(playbackUrl);
    signal.throwIfAborted();

    // Chromium reports `latency` (seconds); the DOM types don't list it.
    const settings: MediaTrackSettings & { latency?: number } =
      stream.getAudioTracks()[0]?.getSettings() ?? {};
    const reported = settings.latency;
    const inputLatencyMs =
      typeof reported === "number" && reported > 0
        ? Math.min(MAX_LATENCY_MS, reported * 1000 + INPUT_SLACK_MS)
        : DEFAULT_INPUT_LATENCY_MS;
    const capture = new AudioWorkletNode(audio, "t3-voice-mode-capture", { channelCount: 1 });
    capture.port.onmessage = ({ data }: MessageEvent<{ pcm?: unknown; endMs?: unknown }>) => {
      if (stopped || muted) return;
      const frame = data.pcm;
      if (!(frame instanceof Uint8Array) || frame.byteLength < 2 || frame.byteLength % 2 !== 0)
        return;
      // How far the audio clock has run past the frame's end is how long it waited to get here;
      // the microphone's own latency comes before that. Both only move the time earlier.
      const waited =
        typeof data.endMs === "number" ? Math.max(0, audio.currentTime * 1000 - data.endMs) : 0;
      options.frame(frame, voiceClock() - waited - inputLatencyMs);
      const pcm = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      let peak = 0;
      for (let at = 0; at < frame.byteLength; at += 2)
        peak = Math.max(peak, Math.abs(pcm.getInt16(at, true)) / 32768);
      options.level?.(peak, "input");
    };
    const source = audio.createMediaStreamSource(stream);
    source.connect(capture);
    // The processor writes silence: connected so the graph keeps pulling it, as dictation does.
    capture.connect(audio.destination);
    offs.push(() => {
      source.disconnect();
      capture.port.onmessage = null;
      capture.port.close();
      capture.disconnect();
    });

    const playback = new AudioWorkletNode(audio, "t3-voice-mode-playback", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    playback.port.onmessage = ({
      data,
    }: MessageEvent<PlayedReport | { type: "level"; level: number }>) => {
      if (stopped) return;
      if ("type" in data) options.level?.(data.level, "output");
      else {
        // A report says when samples left the worklet; they are heard after the output latency,
        // read now since it can change. Never earlier than the previous report, to keep order.
        const latency = Math.min(
          MAX_LATENCY_MS,
          ((audio.outputLatency || 0) + (audio.baseLatency || 0)) * 1000 + OUTPUT_SLACK_MS,
        );
        const due = Math.max(performance.now() + latency, lastPlayedDue);
        lastPlayedDue = due;
        setTimeout(() => !stopped && options.played(data), due - performance.now());
      }
    };
    playback.connect(audio.destination);
    let lastPlayedDue = 0;
    offs.push(() => {
      playback.port.onmessage = null;
      playback.port.close();
      playback.disconnect();
    });
    await audio.resume();
    signal.throwIfAborted();

    return {
      stop: release,
      mute: (next) => {
        muted = next;
        for (const track of stream?.getTracks() ?? []) track.enabled = !next;
        if (next) options.level?.(0, "input");
      },
      play: (id, pcm) => {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
        if (!stopped) playback.port.postMessage({ type: "enqueue", id, audio: pcm });
      },
      flush: () => {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
        if (!stopped) playback.port.postMessage({ type: "flush" });
      },
    };
  } catch (error) {
    await release();
    throw error;
  }
}
