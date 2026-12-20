import { describe, expect, it } from "vitest";
import { cloudEnvelope, daysAgo, revisionSlots, sparkRuns, linkedBand } from "./forecast-grid.js";

describe("forecast history grid", () => {
  const today = "2026-03-09",
    zone = "America/Los_Angeles",
    horizon = 10;
  it("uses local calendar days and shortens the history for each future target", () => {
    expect(daysAgo(today, "2026-03-09T05:00:00Z", zone)).toBe(1);
    const early = { stamp: "2026-02-27T18:00:00Z", value: 3 },
      next = { stamp: "2026-02-28T18:00:00Z", value: 5 };
    const settings = { today, zone, horizon };
    expect(revisionSlots([early, next], settings).slice(0, 2)).toEqual([early, next]);
    expect(revisionSlots([early, next], { ...settings, offset: 1 }).slice(0, 2)).toEqual([null, next]);
    expect(revisionSlots([early, next], { ...settings, offset: 2 }).slice(0, 2)).toEqual([null, null]);
  });
  it("does not interpolate through missing days or link distant bands", () => {
    expect(
      sparkRuns(
        [{ value: 1 }, { value: 2 }, null, { value: 0 }],
        (i) => i,
        (v) => v,
      ),
    ).toBe("M0 1 L1 2 M3 0");
    expect(linkedBand({ start: 1, end: 2 }, { start: 2, end: 2.5 })).toBe(true);
    expect(linkedBand({ start: 1, end: 2 }, { start: 6, end: 7 })).toBe(false);
  });
  it("keeps cloud edges at the captured coordinates and rounds the silhouette", () => {
    const result = cloudEnvelope(
      [
        { x: 16, top: 12, bottom: 54 },
        { x: 52, top: 38, bottom: 85 },
      ],
      100,
      100,
    );
    expect(result).toMatch(/^M.*C.*Z$/);
    expect(result).toContain("16 12");
    expect(result).toContain("52 85");
    expect(result).not.toMatch(/NaN|Infinity/);
    expect(cloudEnvelope([], 100, 100)).toBe("");
  });
  it("keeps zero precipitation as a real value and labels the latest feed distinctly", () => {
    const saved = { stamp: "2026-03-09T15:00:00Z", value: 5 },
      live = { stamp: "2026-03-09T16:00:00Z", value: 0, live: true };
    expect(revisionSlots([live, saved], { today, zone, horizon }).at(-1)).toEqual(live);
  });
});
