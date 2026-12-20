import { expect, it } from "vitest";
import { closestForecast } from "./outfit-weather.js";
const instant = new Date("2026-12-16T18:10:00Z");
it("uses an attributed near-hour publisher, avoids station/model substitution and stale points", () => {
  const series = (id: string, label: string, time: string, value: number, kind: "forecast" | "station" = "forecast") => ({
    id,
    label,
    kind,
    leadDays: null,
    retrievedAt: time,
    provider: id,
    points: [{ time, value }],
    issuedAt: null,
  });
  const day = {
    date: "2026-12-16",
    timezone: "America/Los_Angeles",
    metric: "temperature_2m" as const,
    unit: "°C",
    notices: [],
    series: [
      series("met", "MET Norway", "2026-12-16T18:00:00Z", 6),
      series("weather-gov", "Weather.gov", "2026-12-16T19:00:00Z", 4),
      series("weather-gov", "Weather.gov", "2026-12-16T11:00:00Z", -10),
      series("station", "Station", "2026-12-16T18:00:00Z", 7, "station"),
    ],
  };
  expect(closestForecast(day, instant)).toEqual({ source: "weather-gov", label: "Weather.gov", validAt: "2026-12-16T19:00:00Z", value: 4 });
  expect(closestForecast({ ...day, series: day.series.slice(2) }, instant)).toBeUndefined();
});
