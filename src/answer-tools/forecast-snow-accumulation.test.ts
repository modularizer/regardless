import { expect, it } from "vitest";
import { forecastPeriods, supportedSnowAccumulationMm } from "./forecast-periods.js";

const start = Date.parse("2026-12-21T08:00Z");
const time = (i: number) => new Date(start + i * 3_600_000).toISOString();

it("does not report a 3.5 inch snowpack gain as new snow beside 2.3 inches of falling snow", () => {
  expect(supportedSnowAccumulationMm(88.9, 5.842)).toBeNull();
  expect(supportedSnowAccumulationMm(40, 5.842)).toBe(40);
  expect(supportedSnowAccumulationMm(58.4, 5.842)).toBe(58.4);
  expect(supportedSnowAccumulationMm(0, 0)).toBe(0);
  expect(supportedSnowAccumulationMm(1, 0)).toBeNull();
  expect(supportedSnowAccumulationMm(12, null)).toBeNull();
  expect(supportedSnowAccumulationMm(null, 5.842)).toBeNull();
});

it("compares hourly snowfall with only the snow-depth gain in its own interval", () => {
  const starts = [time(0), time(1)];
  const points = starts.map(stamp => ({ time: stamp, value: -1 }));
  const result = forecastPeriods(starts, points, [], {
    rain: [], showers: [],
    snowfall: [{ time: time(1), value: 5.842 }, { time: time(2), value: 2 }],
    depth: [{ time: time(0), value: .1 }, { time: time(1), value: .1889 }, { time: time(2), value: .1989 }],
  });
  expect(result.windows[1]?.[0]).toMatchObject({ snowfallCm: 5.8, snowAccumulationMm: null });
  expect(result.windows[1]?.[1]).toMatchObject({ snowfallCm: 2, snowAccumulationMm: 10 });
});
