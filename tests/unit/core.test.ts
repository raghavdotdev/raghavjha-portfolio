import { describe, expect, it } from "vitest";
import { clockOffset, correction, expectedPosition, newer } from "@/lib/sync";
import { labelLevels, pickUnder } from "@/lib/quality";
import { zonedToUtc } from "@/lib/format";
import { toVtt } from "@/lib/subtitles";
import type { PlaybackState } from "@/lib/types";

const at = Date.parse("2027-01-01T00:00:00Z");
const s = (p: Partial<PlaybackState>) => ({ playing: true, held: false, position: 100, effective_at: new Date(at).toISOString(), version: 1, ...p }) as PlaybackState;

describe("shared playhead", () => {
  it("advances with the server clock only while playing", () => {
    expect(expectedPosition(s({}), at + 5000)).toBeCloseTo(105);
    expect(expectedPosition(s({ playing: false }), at + 5000)).toBe(100);
    expect(expectedPosition(s({ held: true }), at + 5000)).toBe(100);
  });
  it("waits for a start that is still in the future", () => expect(expectedPosition(s({}), at - 300)).toBe(100));
  it("ignores updates that arrive late", () => {
    const now = s({ version: 5 });
    expect(newer(now, s({ version: 4 }))).toBe(now);
    expect(newer(now, s({ version: 6 })).version).toBe(6);
  });
});
describe("drift correction", () => {
  it("leaves small drift alone, nudges medium, jumps large", () => {
    expect(correction(0.05, false).type).toBe("none");
    expect(correction(0.5, false)).toMatchObject({ type: "rate" });
    expect(correction(-3, false).type).toBe("seek");
  });
  it("slows down when ahead and speeds up when behind, never past 6%", () => {
    for (const d of [0.15, 0.6, 1.1]) {
      const a = correction(d, false), b = correction(-d, false);
      if (a.type !== "rate" || b.type !== "rate") throw new Error("expected a nudge");
      expect(a.rate).toBeLessThan(1); expect(a.rate).toBeGreaterThanOrEqual(0.94);
      expect(b.rate).toBeGreaterThan(1); expect(b.rate).toBeLessThanOrEqual(1.06);
    }
  });
  it("keeps nudging until properly aligned", () => { expect(correction(0.05, true).type).toBe("rate"); expect(correction(0.02, true).type).toBe("none"); });
  it("converges from one second out", () => {
    let d = -1, on = false, t = 0;
    while (Math.abs(d) > 0.05 && t < 60) { const c = correction(d, on); on = c.type === "rate"; d += c.type === "rate" ? (c.rate - 1) * 0.25 : 0; t += 0.25; }
    expect(t).toBeLessThan(45);
  });
});
it("trusts the fastest clock sample", () => {
  expect(clockOffset([{ sent: 0, server: 5400, received: 800 }, { sent: 1000, server: 6020, received: 1040 }])).toBe(5000);
});
describe("quality", () => {
  it("names standard, widescreen and odd ladders without duplicates", () => {
    expect(labelLevels([{ width: 1920, height: 804 }, { width: 640, height: 268 }])).toEqual([1080, 360]);
    expect(labelLevels([{ width: 1280, height: 720 }, { width: 320, height: 184 }, { width: 512, height: 288 }, { width: 848, height: 480 }, { width: 1920, height: 1080 }])).toEqual([720, 240, 360, 480, 1080]);
  });
  it("never exceeds the cap unless there is no choice", () => {
    expect(pickUnder([{ height: 240 }, { height: 480 }], 360)?.height).toBe(240);
    expect(pickUnder([{ height: 720 }], 360)?.height).toBe(720);
    expect(pickUnder([], 360)).toBeUndefined();
  });
});
describe("time zones", () => {
  it("handles India's half hour and US daylight saving", () => {
    expect(zonedToUtc("2027-01-10T21:30", "Asia/Kolkata").toISOString()).toBe("2027-01-10T16:00:00.000Z");
    expect(zonedToUtc("2027-01-10T21:30", "America/New_York").toISOString()).toBe("2027-01-11T02:30:00.000Z");
    expect(zonedToUtc("2027-07-10T21:30", "America/New_York").toISOString()).toBe("2027-07-11T01:30:00.000Z");
    expect(zonedToUtc("2027-03-14T03:30", "America/New_York").toISOString()).toBe("2027-03-14T07:30:00.000Z");
  });
});
it("converts srt and rejects other files", () => {
  expect(toVtt("1\r\n00:00:01,500 --> 00:00:02,000\r\nHi, you")).toContain("00:00:01.500 --> 00:00:02.000\nHi, you");
  expect(() => toVtt("hello")).toThrow();
});
