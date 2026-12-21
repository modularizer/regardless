import { expect, it } from "vitest";
import { blendSnowpack, forecastPeriods, localDaySnowfallCm, snowpackWindow } from "./forecast-periods.js";

const day = "2026-12-21";
const start = Date.parse(day + "T08:00Z");
const time = (i: number) => new Date(start + i * 3_600_000).toISOString();
const local = (i: number) => i < 24 ? day + "T" + String(i).padStart(2, "0") + ":00" : "2026-12-22T00:00";

it("totals the 24 hours ending at the same midnight as the ground depth forecast", () => {
  const times = Array.from({ length: 25 }, (_, i) => local(i));
  const snow = times.map((_, i) => i === 0 ? 99 : i === 24 ? 5.84 : 0);
  expect(localDaySnowfallCm(day, times, snow, "America/Los_Angeles")).toBe(5.84);
  expect(localDaySnowfallCm(day, times, snow, "Bogus/Timezone")).toBeNull();
  const spring = times.map((stamp, i) => (i === 24 ? "2026-03-09" : "2026-03-08") + stamp.slice(10));
  expect(localDaySnowfallCm("2026-03-08", spring, snow, "America/Los_Angeles")).toBeNull();
  expect(localDaySnowfallCm(day, times.slice(0, -1), snow)).toBeNull();
  expect(localDaySnowfallCm(day, [...times, times[5]!], [...snow, 20])).toBeNull();
});

it("retains a conflicting snowpack forecast and signed snowpack losses without changing the snowfall", () => {
  expect(snowpackWindow(.05, .1389)).toEqual({ startMm: 50, endMm: 138.9, changeMm: 88.9 });
  expect(snowpackWindow(.05, .03)).toEqual({ startMm: 50, endMm: 30, changeMm: -20 });
  expect(snowpackWindow(.05, null)).toBeNull();
  expect(blendSnowpack([null, snowpackWindow(.05, .03), snowpackWindow(.03, .09)])).toEqual({
    startMm: 40, endMm: 60, changeMm: 20,
  });
});

it("pairs hourly snowfall and snowpack with the same reported start and end", () => {
  const starts = [time(0), time(1)];
  const points = starts.map(stamp => ({ time: stamp, value: -1 }));
  const result = forecastPeriods(starts, points, [], {
    rain: [], showers: [],
    snowfall: [{ time: time(1), value: 5.8 }, { time: time(2), value: 2 }],
    depth: [{ time: time(0), value: .1 }, { time: time(1), value: .1889 }, { time: time(2), value: .1989 }],
  });
  expect(result.windows[1]?.[0]).toMatchObject({
    snowfallCm: 5.8, snowpack: { startMm: 100, endMm: 188.9, changeMm: 88.9 }, snowAccumulationMm: 88.9,
  });
  expect(result.windows[1]?.[1]).toMatchObject({ snowfallCm: 2, snowAccumulationMm: 10 });
});
