import { expect, it } from "vitest";
import { illustratedWeather, replayFocus, replayInterval, replayRowHeight, sharedCloudHours } from "./forecast-replay-art.js";

it("gives a three-hour rain burst its real vertical extent instead of a day-high icon", () => {
  const layout = replayInterval({ start: 2 + 5 / 24, end: 2 + 8 / 24 }, (x) => x, 10, replayRowHeight(24));
  expect(layout?.top).toBeCloseTo(92.75);
  expect(layout?.height).toBeCloseTo(5.25);
});

it("maps rain and cloud at the same forecast time to the same Y coordinates", () => {
  const cloud = { start: 3.25, end: 3.75, kind: "cloud" };
  const rain = { ...cloud, kind: "rain" };
  const before = { start: 2.75, end: 3.25, kind: "cloud" };
  const afternoon = (x) => (x - 3.5) * 24;
  expect(sharedCloudHours([before, cloud], [rain])).toEqual([cloud]);
  expect(replayInterval(rain, afternoon, 12, 38)).toEqual({ top: 0, height: 228 });
  expect(replayInterval(cloud, afternoon, 12, 38)).toEqual(replayInterval(rain, afternoon, 12, 38));
  expect(replayInterval(before, afternoon, 12, 38)).toBeNull();
});

it("can leave a lingering shower to focus on a stronger measured storm", () => {
  const shower = { kind: "rain", peak: 0.63 },
    storm = { kind: "wet", peak: 0.91 };
  const strength = (b) => b.peak;
  expect(replayFocus(storm, [shower], strength)).toBe(storm);
  expect(replayFocus(storm, [{ ...shower, rate: 2, peak: 0.88 }], strength)?.kind).toBe("rain");
});

it("chooses a preview from conditions at the same time, not from another date", () => {
  const rain = { kind: "wet", start: 4, end: 5 },
    thunder = { kind: "thunder", start: 4.25, end: 4.75 };
  expect(illustratedWeather(rain, [thunder])).toBe("thunder");
  expect(illustratedWeather(rain, [{ ...thunder, start: 3, end: 4 }])).toBe("wet");
  expect(illustratedWeather(rain, [{ ...thunder, kind: "snow" }])).toBe("snow");
});
