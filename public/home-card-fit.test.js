import { expect, it } from "vitest";
import { dailyForecastGridMinimum, fitWeatherSurfaces } from "./home-card-fit.js";
it("shares the height loss and keeps all forecast rows in one grid", () => {
  const fit = fitWeatherSurfaces({ overflow: 160, grid: 540, hero: 320, gridMin: 240, heroMin: 104 });
  expect(fit).toEqual({ grid: 447, hero: 253, left: 0 });
});
it("protects the readable minimums and leaves remaining height to normal scrolling", () => {
  expect(fitWeatherSurfaces({ overflow: 200, grid: 320, hero: 150, gridMin: 240, heroMin: 104 })).toEqual({
    grid: 240,
    hero: 104,
    left: 74,
  });
  expect(fitWeatherSurfaces({ overflow: 80, grid: 400, hero: 0, gridMin: 240, heroMin: 0 })).toEqual({ grid: 320, hero: 0, left: 0 });
});

it("reserves full equal-height rows for wrapped forecasts, including awaiting leads", () => {
  expect(dailyForecastGridMinimum(6, 52)).toBe(313);
  expect(dailyForecastGridMinimum(6, 52, 62.5)).toBe(376);
  expect(dailyForecastGridMinimum(4, 84, 55)).toBe(337);
  expect(dailyForecastGridMinimum(11, 29, 40)).toBe(441);
});
