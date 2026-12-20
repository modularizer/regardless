import { expect, it } from "vitest";
import { forecastCellWind } from "./home-weather-preview.js";

const kmh = (mph) => mph * 1.609344;

it("omits missing wind and wind at or below 10 mph, even if a gust is available", () => {
  expect(forecastCellWind({ gustKmh: kmh(30) })).toBeNull();
  expect(forecastCellWind({ windKmh: kmh(10), gustKmh: kmh(40) })).toBeNull();
  expect(forecastCellWind({ windKmh: kmh(9) })).toBeNull();
});

it("shows a separate gust only when it is at least 10 mph above wind", () => {
  expect(forecastCellWind({ windKmh: kmh(12), gustKmh: kmh(21.9) })).toEqual({ wind: 12, gust: null });
  expect(forecastCellWind({ recap: { windKmh: kmh(12), gustKmh: kmh(22) } })).toEqual({ wind: 12, gust: 22 });
  expect(forecastCellWind({ windKmh: kmh(15), gustKmh: null })).toEqual({ wind: 15, gust: null });
});
