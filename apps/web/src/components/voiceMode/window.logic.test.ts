import { describe, expect, it } from "vite-plus/test";

import { parseWindow, resolveWindow, type VoiceWindow } from "./window.logic";

// Every case names its zone, so nothing depends on the machine's own zone
// (the core passes `systemTimeZone()` in; tests never read it).
const LA = "America/Los_Angeles";
const LONDON = "Europe/London";

function at(
  window: VoiceWindow,
  now: string,
  timeZone: string,
): { start: string; end: string; words: string } {
  const { start, end, words } = resolveWindow(window, {
    now: Date.parse(now),
    timeZone,
  });
  return { start, end, words };
}

describe("recap windows (voice design §5)", () => {
  it("resolves overnight to 7 PM yesterday until 8 AM local", () => {
    // 10:00 PDT on 2026-10-30 (17:00Z).
    expect(at({ preset: "overnight" }, "2026-10-30T17:00:00.000Z", LA)).toEqual({
      start: "2026-10-30T02:00:00.000Z",
      end: "2026-10-30T15:00:00.000Z",
      words: "7 PM yesterday to 8 AM",
    });
  });

  it("ends overnight now when asked before 8 AM", () => {
    // 06:30 PDT.
    expect(at({ preset: "overnight" }, "2026-10-30T13:30:00.000Z", LA)).toEqual({
      start: "2026-10-30T02:00:00.000Z",
      end: "2026-10-30T13:30:00.000Z",
      words: "7 PM yesterday to now",
    });
  });

  it("follows the zone it is given, not the machine’s", () => {
    // London is on GMT again by 2026-10-30 (BST ended on the 25th), so the
    // same instant gives 19:00Z to 08:00Z, seven hours off Los Angeles.
    expect(at({ preset: "overnight" }, "2026-10-30T17:00:00.000Z", LONDON)).toMatchObject({
      start: "2026-10-29T19:00:00.000Z",
      end: "2026-10-30T08:00:00.000Z",
    });
  });

  it("spans the fall-back night as 14 hours and the spring-forward night as 12", () => {
    // US DST ends 2026-11-01 at 02:00 PDT.
    const fall = at({ preset: "overnight" }, "2026-11-01T18:00:00.000Z", LA);
    expect(fall).toMatchObject({
      start: "2026-11-01T02:00:00.000Z",
      end: "2026-11-01T16:00:00.000Z",
    });
    // US DST starts 2026-03-08 at 02:00 PST.
    const spring = at({ preset: "overnight" }, "2026-03-08T18:00:00.000Z", LA);
    expect(spring).toMatchObject({
      start: "2026-03-08T03:00:00.000Z",
      end: "2026-03-08T15:00:00.000Z",
    });
    expect((Date.parse(fall.end) - Date.parse(fall.start)) / 3_600_000).toBe(14);
    expect((Date.parse(spring.end) - Date.parse(spring.start)) / 3_600_000).toBe(12);
  });

  it("moves a since time inside the DST gap to the first valid instant", () => {
    // 02:30 doesn't exist on 2026-03-08 in Los Angeles: it starts at 03:00 PDT.
    expect(at({ since: "02:30" }, "2026-03-08T18:00:00.000Z", LA)).toMatchObject({
      start: "2026-03-08T10:00:00.000Z",
    });
  });

  it("resolves today, yesterday and hours", () => {
    const now = "2026-10-30T17:00:00.000Z";
    expect(at({ preset: "today" }, now, LA)).toEqual({
      start: "2026-10-30T07:00:00.000Z",
      end: now,
      words: "midnight to now",
    });
    expect(at({ preset: "yesterday" }, now, LA)).toEqual({
      start: "2026-10-29T07:00:00.000Z",
      end: "2026-10-30T07:00:00.000Z",
      words: "yesterday, midnight to midnight",
    });
    expect(at({ hours: 2 }, now, LA)).toEqual({
      start: "2026-10-30T15:00:00.000Z",
      end: now,
      words: "the past 2 hours",
    });
    expect(at({ hours: 1 }, now, LA).words).toBe("the past hour");
  });

  it("takes the latest such local time before now for since", () => {
    // 10:00 PDT: 09:15 is this morning, 13:30 is yesterday's.
    const now = "2026-10-30T17:00:00.000Z";
    expect(at({ since: "09:15" }, now, LA)).toEqual({
      start: "2026-10-30T16:15:00.000Z",
      end: now,
      words: "9:15 AM to now",
    });
    expect(at({ since: "13:30" }, now, LA)).toEqual({
      start: "2026-10-29T20:30:00.000Z",
      end: now,
      words: "1:30 PM yesterday to now",
    });
  });

  it("takes the local date from the zone, not from UTC (p11 r1)", () => {
    // 19:00 PDT on 2026-10-30 is already 2026-10-31 in UTC.
    const now = "2026-10-31T02:00:00.000Z";
    expect(at({ preset: "overnight" }, now, LA)).toEqual({
      start: "2026-10-30T02:00:00.000Z",
      end: "2026-10-30T15:00:00.000Z",
      words: "7 PM yesterday to 8 AM",
    });
    expect(at({ preset: "today" }, now, LA)).toEqual({
      start: "2026-10-30T07:00:00.000Z",
      end: now,
      words: "midnight to now",
    });
    expect(at({ since: "18:00" }, now, LA)).toEqual({
      start: "2026-10-31T01:00:00.000Z",
      end: now,
      words: "6 PM to now",
    });
  });

  it("spans yesterday as 25 hours after the fall-back day and 23 after the spring-forward day (p11 r1)", () => {
    // Asked at 10:00 PST on 2026-11-02: 2026-11-01 had 25 hours.
    const fall = at({ preset: "yesterday" }, "2026-11-02T18:00:00.000Z", LA);
    expect(fall).toMatchObject({
      start: "2026-11-01T07:00:00.000Z",
      end: "2026-11-02T08:00:00.000Z",
    });
    // Asked at 10:00 PDT on 2026-03-09: 2026-03-08 had 23 hours.
    const spring = at({ preset: "yesterday" }, "2026-03-09T17:00:00.000Z", LA);
    expect(spring).toMatchObject({
      start: "2026-03-08T08:00:00.000Z",
      end: "2026-03-09T07:00:00.000Z",
    });
    // A since time that falls back to the day before keeps its local clock.
    expect(at({ since: "00:30" }, "2026-11-02T08:10:00.000Z", LA)).toEqual({
      start: "2026-11-01T07:30:00.000Z",
      end: "2026-11-02T08:10:00.000Z",
      words: "12:30 AM yesterday to now",
    });
  });

  it("accepts only the structured windows", () => {
    expect(parseWindow({ hours: 3 })).toEqual({ hours: 3 });
    expect(parseWindow({ preset: "overnight" })).toEqual({
      preset: "overnight",
    });
    expect(parseWindow({ since: "07:05" })).toEqual({ since: "07:05" });
    for (const bad of [
      undefined,
      null,
      "overnight",
      [],
      {},
      { hours: 0 },
      { hours: 49 },
      { hours: 1.5 },
      { preset: "last-week" },
      { since: "7:05" },
      { since: "24:00" },
      { hours: 2, preset: "today" },
      { start: "2026-10-30T00:00:00.000Z" },
    ]) {
      expect(parseWindow(bad)).toBeUndefined();
    }
  });
});
