import { describe, expect, it } from "vitest";
import { compareWeatherDates, homeWeatherAnniversaries, parseHomeForecastDays, sharedWindBearing } from "./home-weather.js";

describe("same-date weather", () => {
  it("averages only the previous ten matching dates and preserves zeros and missing readings", () => {
    const data = {
      time: ["2006-12-17", "2016-12-17", "2024-12-17", "2025-12-16", "2025-12-17", "2026-12-17"],
      temperature_2m_max: [8, 1, 2, 99, 3, 99],
      temperature_2m_min: [3, null, -4, 50, -2, 50],
      precipitation_sum: [2, 0, null, 55, 4, 55],
    };
    const result = compareWeatherDates(data, "2026-12-17");
    expect(result.selected.map(({ weather }) => weather?.high ?? null)).toEqual([3, 2, null, 1, 8]);
    expect(result.decade).toEqual({ high: { value: 2, count: 3 }, low: { value: -3, count: 2 }, precipitationMm: { value: 2, count: 2 } });
  });

  it("does not substitute adjacent dates in non-leap years", () => {
    const result = compareWeatherDates({ time: ["2016-02-29", "2020-02-29", "2023-02-28"], temperature_2m_max: [2, 8, 90] }, "2024-02-29");
    expect(result.selected[0]).toMatchObject({ date: null, weather: null });
    expect(result.decade.high).toEqual({ value: 5, count: 2 });
  });

  it("rejects dates outside the supported range before an upstream call", async () => {
    const place = { latitude: 44.06, longitude: -121.32, timezone: "America/Los_Angeles" };
    const now = new Date("2026-12-17T04:00:00Z");
    await expect(homeWeatherAnniversaries({ ...place, date: "2026-12-27" }, now)).rejects.toThrow("1960");
    await expect(homeWeatherAnniversaries({ ...place, date: "1959-12-16" }, now)).rejects.toThrow("1960");
  });
});


it("carries independent daily peak wind and gust fields without inventing a missing value", () => {
  const data = { daily: { time: ["2026-12-17", "2026-12-18"], temperature_2m_max: [8, 9],
    wind_speed_10m_max: [25, 0], wind_gusts_10m_max: [43] } };
  expect(parseHomeForecastDays(data, "auto")).toMatchObject([{ windKmh: 25, gustKmh: 43 }, { windKmh: 0, gustKmh: null }]);
});


it("blends direction across north without inventing direction from opposing forecasts", () => {
  expect(sharedWindBearing([350, 10])).toBeCloseTo(0);
  expect(sharedWindBearing([90, 270])).toBeNull();
  expect(sharedWindBearing([null])).toBeNull();
});
