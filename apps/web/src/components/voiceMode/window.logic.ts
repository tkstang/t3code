// Custom (tkstang/voice): ported from Switchboard src/core/voice/window.ts and the wall-clock
// helpers of src/core/ops/snooze-times.ts at 782442c.
/**
 * Recap windows: the model passes a structured window, never an instant, resolved in the page's
 * time zone with DST gaps moving forward and overlaps taking the earlier instant. Overnight is
 * 19:00 the previous day to 08:00; hours run from 1 to 48.
 */

export type VoiceWindow =
  /** Now − n hours, n an integer from 1 to 48. */
  | { readonly hours: number }
  | { readonly preset: "overnight" | "today" | "yesterday" }
  /** The latest local `HH:MM` before now, to now. */
  | { readonly since: string };

export interface ResolvedWindow {
  /** ISO instants, start inclusive and end exclusive. */
  readonly start: string;
  readonly end: string;
  readonly timeZone: string;
  /** What it covered, for the spoken recap: "7 PM yesterday to 8 AM". */
  readonly words: string;
}

export const OVERNIGHT_START_HOUR = 19;
export const OVERNIGHT_END_HOUR = 8;
export const MAX_WINDOW_HOURS = 48;

const HOUR_MS = 3_600_000;
const SINCE_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/u;

/** Checks a model-supplied window; anything else is `undefined`. */
export function parseWindow(value: unknown): VoiceWindow | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const keys = Object.keys(value);
  if (keys.length !== 1) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.hours === "number" &&
    Number.isInteger(record.hours) &&
    record.hours >= 1 &&
    record.hours <= MAX_WINDOW_HOURS
  ) {
    return { hours: record.hours };
  }
  if (record.preset === "overnight" || record.preset === "today" || record.preset === "yesterday") {
    return { preset: record.preset };
  }
  if (typeof record.since === "string" && SINCE_PATTERN.test(record.since)) {
    return { since: record.since };
  }
  return undefined;
}

/** Resolves a checked window at `now` in `timeZone` (an IANA name). */
export function resolveWindow(
  window: VoiceWindow,
  options: { readonly now: number; readonly timeZone: string },
): ResolvedWindow {
  const { now, timeZone } = options;
  const today = localWall(timeZone, now);
  const at = (days: number, hour: number, minute = 0): number =>
    instantOfWall(timeZone, {
      year: today.year,
      month: today.month,
      day: today.day + days,
      hour,
      minute,
    });
  const resolved = (start: number, end: number, words: string) => ({
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    timeZone,
    words,
  });

  if ("hours" in window) {
    return resolved(
      now - window.hours * HOUR_MS,
      now,
      window.hours === 1 ? "the past hour" : `the past ${window.hours} hours`,
    );
  }
  if ("since" in window) {
    const [hour, minute] = window.since.split(":").map(Number) as [number, number];
    const todayAt = at(0, hour, minute);
    const start = todayAt < now ? todayAt : at(-1, hour, minute);
    return resolved(
      start,
      now,
      `${clock(timeZone, start)}${dayWord(timeZone, start, today)} to now`,
    );
  }
  switch (window.preset) {
    case "overnight": {
      const start = at(-1, OVERNIGHT_START_HOUR);
      const morning = at(0, OVERNIGHT_END_HOUR);
      const end = Math.min(morning, now);
      return resolved(
        start,
        end,
        `${clock(timeZone, start)} yesterday to ${end === now ? "now" : clock(timeZone, end)}`,
      );
    }
    case "today":
      return resolved(at(0, 0), now, "midnight to now");
    case "yesterday":
      return resolved(at(-1, 0), at(0, 0), "yesterday, midnight to midnight");
  }
}

/** "7 PM" or "7:30 PM" on the zone's clock. */
function clock(timeZone: string, instant: number): string {
  const { hour, minute } = localWall(timeZone, instant);
  const suffix = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return minute === 0
    ? `${twelve} ${suffix}`
    : `${twelve}:${String(minute).padStart(2, "0")} ${suffix}`;
}

/** " yesterday" when `instant` falls on the day before `today`, else "". */
function dayWord(timeZone: string, instant: number, today: WallParts): string {
  const day = localWall(timeZone, instant);
  return day.year === today.year && day.month === today.month && day.day === today.day
    ? ""
    : " yesterday";
}

const DAY_MS = 24 * HOUR_MS;

function localWall(timeZone: string, instant: number): WallParts {
  return wallParts(formatter(timeZone), instant);
}

function instantOfWall(
  timeZone: string,
  wall: {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly hour: number;
    readonly minute: number;
  },
): number {
  return wallToInstant(
    formatter(timeZone),
    Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute),
  );
}

function wallToInstant(format: Intl.DateTimeFormat, wall: number): number {
  const offsets = new Set([offsetAt(format, wall - DAY_MS), offsetAt(format, wall + DAY_MS)]);
  const candidates = [...offsets].map((offset) => wall - offset);
  const valid = candidates.filter((instant) => wallAsUtc(format, instant) === wall);
  if (valid.length > 0) {
    return Math.min(...valid);
  }
  // A gap: the local clock jumps over `wall` between the two candidates.
  let low = Math.min(...candidates);
  let high = Math.max(...candidates);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (wallAsUtc(format, middle) >= wall) {
      high = middle;
    } else {
      low = middle;
    }
  }
  return high;
}

function offsetAt(format: Intl.DateTimeFormat, instant: number): number {
  const whole = Math.floor(instant / 1000) * 1000;
  return wallAsUtc(format, whole) - whole;
}

function wallAsUtc(format: Intl.DateTimeFormat, instant: number): number {
  const parts = wallParts(format, instant);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

interface WallParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

function wallParts(format: Intl.DateTimeFormat, instant: number): WallParts {
  const values: Record<string, number> = {};
  for (const part of format.formatToParts(new Date(instant))) {
    if (part.type !== "literal") {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values.year ?? 0,
    month: values.month ?? 1,
    day: values.day ?? 1,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let format = formatters.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, format);
  }
  return format;
}

/** Snooze presets voice reads as words: no clock time, so a read-back can't drift. */
export const SNOOZE_PRESETS = [
  "an-hour",
  "tomorrow-morning",
  "day-after-tomorrow-morning",
  "next-week",
] as const;
export type SnoozePreset = (typeof SNOOZE_PRESETS)[number];
const MORNING_HOUR = 9;

/**
 * The instant a preset names, computed when the act is sent: now + 1 hour, or 09:00 local on the
 * next day, the day after, or the next Monday strictly after today.
 */
export function snoozeInstant(
  preset: SnoozePreset,
  options: { readonly now: number; readonly timeZone: string },
): string {
  const { now, timeZone } = options;
  if (preset === "an-hour") return new Date(now + HOUR_MS).toISOString();
  const today = localWall(timeZone, now);
  let days: number;
  if (preset === "tomorrow-morning") days = 1;
  else if (preset === "day-after-tomorrow-morning") days = 2;
  else {
    // 0 is Sunday; Monday is 1. A Monday goes a week on.
    const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
    days = (1 - weekday + 7) % 7 || 7;
  }
  return new Date(
    instantOfWall(timeZone, {
      year: today.year,
      month: today.month,
      day: today.day + days,
      hour: MORNING_HOUR,
      minute: 0,
    }),
  ).toISOString();
}
