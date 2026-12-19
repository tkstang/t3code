// Custom (tkstang/voice): the one clock voice's confirmation timing runs on. See
// fork/features/voice.md.

/** Epoch-like milliseconds that never jump with wall-clock changes. */
export const voiceClock = (): number => performance.timeOrigin + performance.now();
