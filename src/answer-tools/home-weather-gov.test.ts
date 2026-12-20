import { describe, expect, it } from "vitest";
import { capturedNwsHomeDays, readNwsHomeHours } from "./home-weather-gov.js";

const sample = (temperature: number, updateTime = "2026-12-17T11:00:00Z") =>
  JSON.stringify({
    properties: {
      updateTime,
      periods: [
        {
          startTime: "2026-12-18T00:00:00-08:00",
          isDaytime: false,
          shortForecast: "Chance Snow Showers",
          temperature,
          temperatureUnit: "F",
          windSpeed: "8 mph",
          windDirection: "N",
          probabilityOfPrecipitation: { value: 45 },
        },
        {
          startTime: "2026-12-18T02:00:00-08:00",
          isDaytime: false,
          shortForecast: "Mostly Cloudy",
          temperature: 32,
          temperatureUnit: "F",
          windSpeed: "5 to 10 mph",
        },
      ],
    },
  });

describe("Weather.gov Home source", () => {
  it("keeps genuine hourly values, and doesn't turn probability into rain or snow amounts", () => {
    const result = readNwsHomeHours(sample(41));
    expect(result.hours.get("2026-12-18T08:00:00.000Z")).toMatchObject({
      temperature: 5,
      condition: "snowShowers",
      precipitationProbability: 45,
      rainMm: null,
      snowfallCm: null,
      precipitationMm: null,
      gustKmh: null,
    });
    expect(result.hours.get("2026-12-18T10:00:00.000Z")?.windKmh).toBeNull();
  });
  it("uses the newest actual capture on the lead day, never a future or reconstructed capture", () => {
    const row = capturedNwsHomeDays(
      [
        { retrievedAt: "2026-12-17T11:30:00Z", body: sample(39) },
        { retrievedAt: "2026-12-18T06:30:00Z", body: new TextEncoder().encode(sample(41)) },
        { retrievedAt: "2026-12-18T07:30:00Z", body: sample(90, "2026-12-19T08:00:00Z") },
        { retrievedAt: "2026-12-19T10:00:00Z", body: sample(99) },
        { retrievedAt: "2026-12-15T19:00:00Z", body: "invalid" },
      ],
      ["2026-12-18"],
      "America/Los_Angeles",
      new Date("2026-12-18T22:00:00Z"),
    );
    expect(row[0]?.lead).toBe(1);
    const day = row[0]?.days[0];
    expect(day).toMatchObject({ high: 5, low: 0, capturedAt: "2026-12-18T06:30:00Z", issuedAt: "2026-12-17T11:00:00.000Z" });
    expect(day?.hourly[1]).toEqual([null, null, null, null]);
    expect(row.slice(1).flatMap((lead) => lead.days)).toEqual([]);
  });
});
