import { hourlyPrecipitationCount, precipitationMarkCount } from "./weather-icon.js";
import { expect, it } from "vitest";
import { forecastPrecipitation, homeForecastIconReading } from "./home-precipitation.js";
import { weatherAmountDetails } from "./home-weather-preview.js";

it("does not put snowflakes on a zero-snow rain forecast, even when its daily code says snow", () => {
  const day = { condition: "snow", precipitationMm: 2.8, rainMm: 2.8, snowfallCm: 0, snowAccumulationMm: 0,
    stormTiming: [{ kind: "rain", from: 10 / 24, to: 13 / 24 }] };
  expect(forecastPrecipitation(day)).toMatchObject({ condition: "rain", kinds: ["rain"] });
  expect(homeForecastIconReading(day).condition).toBe("rain");
  expect(weatherAmountDetails(day)).toEqual(["Rain: 0.11 in"]);
});

it("preserves falling snow without pretending it accumulates", () => {
  const day = { condition: "snow", snowfallCm: 2.54 };
  expect(forecastPrecipitation(day).snow).toBe(true);
  expect(weatherAmountDetails(day)).toEqual([]);
  expect(weatherAmountDetails({ ...day, snowAccumulationMm: 0 })).toEqual(["Projected snowpack gain: 0 in"]);
});

it("shows separate rain and snow indications when both are forecast", () => {
  const day = { condition: "snow", snowfallCm: 0.2, rainMm: 7 };
  expect(forecastPrecipitation(day).kinds).toEqual(["rain", "snow"]);
  expect(homeForecastIconReading(day)).toMatchObject({ precipType: "rainAndSnow", rainfallMm: 7, snowfallCm: 0.2 });
});


it("uses independent snow and rain amounts for their visible mark counts", () => {
  expect(precipitationMarkCount("snow", 0)).toBe(0);
  expect(precipitationMarkCount("rain", 0)).toBe(0);
  expect(precipitationMarkCount("snow", 4)).toBeGreaterThan(precipitationMarkCount("snow", 0.3));
  expect(precipitationMarkCount("rain", 12)).toBeGreaterThan(precipitationMarkCount("rain", 1));
  expect(precipitationMarkCount("snow", null)).toBe(1);
});


it("uses three hourly tiers without inventing a rate for zero or missing data", () => {
  expect([null, 0, .8, 2, 9].map(mm => hourlyPrecipitationCount("rain", mm))).toEqual([0, 0, 1, 2, 3]);
  expect([null, 0, .2, 1, 2].map(cm => hourlyPrecipitationCount("snow", cm))).toEqual([0, 0, 1, 2, 3]);
});


it("keeps the known overcast meaning of older cloudy records", () => {
  expect(homeForecastIconReading({condition: "cloudy", temperature: 3}).condition).toBe("overcast");
  expect(homeForecastIconReading({temperature: 3}).condition).toBe("");
});
