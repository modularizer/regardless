import { describe, expect, it } from "vitest";
import { compareStormSnapshots, localWatchHour, reviewStormSnapshot, stormChangeDate, stormChangeText, stormSnapshot } from "./home-storm-watch.js";

const hour = 3_600_000;
const first = Date.parse("2026-12-18T00:00:00Z");
const time = offset => new Date(first + hour * offset).toISOString().slice(0, 16);
const run = (at, events = [], missing = []) => stormSnapshot({
  source: "GFS", retrievedAt: new Date(first + at * hour).toISOString(),
  hours: Array.from({ length: 170 }, (_, i) => ({
    time: time(i),
    rainMm: missing.includes(i) ? null : 0,
    snowfallCm: 0,
    gustKmh: 8,
    ...Object.fromEntries(events.filter(([start, end]) => start <= i && i < end).map(([, , name, value]) => [name, value])),
  })),
});
const compare = (a, b) => compareStormSnapshots(a, b, time(8));
describe("storm revisions", () => {
  it("reports a later snow onset with falling snow amounts in inches", () => {
    const result = compare(run(0, [[29, 34, "snowfallCm", 1]]), run(6, [[35, 40, "snowfallCm", 2]]));
    expect(result).toMatchObject([{ kind: "snow", shift: 6, intensity: "stronger" }]);
    expect(stormChangeText(result[0])).toMatchObject({ title: "Snow starts 6h later", detail: expect.stringContaining("2.0 in → 3.9 in falling snow") });
    expect(stormChangeDate(result[0])).toBe("2026-12-19");
  });
  it("reports a meaningful change in when a storm clears", () => {
    const [change] = compare(run(0, [[29, 38, "rainMm", 2]]), run(6, [[29, 34, "rainMm", 3.6]]));
    expect(change).toMatchObject({ shift: 0, endShift: -4, intensity: null });
    expect(stormChangeText(change).title).toBe("Rain ends 4h earlier");
  });
  it("reports significant new and dropped forecasts without calling gaps dry", () => {
    const dry = run(0), rainy = run(6, [[43, 48, "rainMm", 2]]);
    expect(compare(dry, rainy)).toMatchObject([{ kind: "rain", type: "added" }]);
    expect(compare(rainy, run(12))).toMatchObject([{ kind: "rain", type: "removed" }]);
    expect(compare(rainy, run(12, [], [45]))).toEqual([]);
  });
  it("skips small timing and intensity changes, duplicate and stale snapshots", () => {
    const a = run(0, [[28, 34, "rainMm", 2]]);
    expect(compare(a, run(6, [[29, 35, "rainMm", 2.2]]))).toEqual([]);
    expect(compare(a, run(0, [[48, 56, "rainMm", 3]]))).toEqual([]);
    expect(compare(a, run(42, [[48, 56, "rainMm", 3]]))).toEqual([]);
    expect(compare(a, { ...a, source: "ICON", at: a.at + 3 * hour })).toEqual([]);
    expect(stormSnapshot({ stale: true })).toBeNull();
  });
  it("does not turn two candidate systems into a motion alert", () => {
    const old = run(0, [[30, 35, "rainMm", 2], [45, 50, "rainMm", 2]]);
    expect(compare(old, run(6, [[37, 42, "rainMm", 2]]))).toEqual([]);
  });
  it("reports stronger gusts and excludes ongoing storms from onset alerts", () => {
    const a = run(0, [[20, 25, "gustKmh", 60]]);
    expect(compare(a, run(6, [[20, 25, "gustKmh", 82]]))).toMatchObject([{ kind: "wind", shift: 0, intensity: "stronger" }]);
    expect(compare(run(0, [[4, 16, "rainMm", 2]]), run(6, [[10, 18, "rainMm", 2.5]]))).toEqual([]);
  });
  it("uses the selected location’s wall clock, not the browser offset", () => {
    expect(localWatchHour(new Date("2026-12-18T05:59:00Z"), "America/Los_Angeles")).toBe("2026-12-17T21:00");
  });
});

describe("watching across multiple revisions", () => {
  it("notices two small delays once they add up, without repeating the last alert", () => {
    const snow = (at, start) => run(at, [[start, start + 5, "snowfallCm", 1]]);
    const first = reviewStormSnapshot(null, null, snow(0, 29), time(8));
    const second = reviewStormSnapshot(first.baseline, first.anchors, snow(6, 31), time(8));
    expect(second.changes).toEqual([]);
    const third = reviewStormSnapshot(second.baseline, second.anchors, snow(12, 33), time(8));
    expect(third.changes).toMatchObject([{ kind: "snow", shift: 4 }]);
    const fourth = reviewStormSnapshot(third.baseline, third.anchors, snow(18, 33), time(8));
    expect(fourth.changes).toEqual([]);
  });

  it("does not carry timing drift across an ambiguous split", () => {
    const rain = (at, events) => run(at, events.map(([a, b]) => [a, b, "rainMm", 2]));
    const first = reviewStormSnapshot(null, null, rain(0, [[29, 39]]), time(8));
    const split = reviewStormSnapshot(first.baseline, first.anchors, rain(6, [[29, 35], [37, 42]]), time(8));
    const later = reviewStormSnapshot(split.baseline, split.anchors, rain(12, [[33, 43]]), time(8));
    expect(later.changes).toEqual([]);
  });

  it("labels snowfall amounts independently of ground depth, including cancelled snow", () => {
    const dry = run(0);
    const snow = run(6, [[43, 48, "snowfallCm", 2]]);
    expect(stormChangeText(compare(dry, snow)[0]).detail).toContain("3.9 in falling snow");
    expect(stormChangeText(compare(snow, run(12))[0]).detail).toContain("3.9 in falling snow");
  });
});
