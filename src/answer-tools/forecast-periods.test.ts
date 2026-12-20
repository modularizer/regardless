import { expect, it } from "vitest";
import { weeklyForecastEvolution, type WeeklyReaders } from "./weekly-forecast-evolution.js";
import { forecastPeriods } from "./forecast-periods.js";

const hour = 3_600_000;
const start = Date.parse("2025-11-02T07:00Z");
const time = (i: number) => new Date(start + i * hour).toISOString();

it("buckets original forecast hours without making missing rainfall or temperatures zero", () => {
  const starts = Array.from({ length: 25 }, (_, i) => time(i));
  const temperatures = starts.map((time, i) => ({ time, value: i === 4 ? null : i }));
  const rain = starts.map((_, i) => ({ time: time(i + 1), value: i === 9 ? null : 1 }));
  const result = forecastPeriods(starts, temperatures, rain);
  expect(result.windows[1]).toHaveLength(25);
  expect(result.windows[3]).toHaveLength(9);
  expect(result.windows[6]).toHaveLength(5);
  expect(result.windows[12]).toHaveLength(3);
  expect(result.windows[12]?.[0]).toMatchObject({ low: null, high: null, precipitationMm: null });
  expect(result.windows[6]?.[4]).toMatchObject({ expectedHours: 1, low: 24, high: 24, precipitationMm: 1 });
  expect(result.windows[1]?.[0]).toMatchObject({ high: 0, precipitationMm: 1 });
  expect(result.windows[1]?.[9]).toMatchObject({ high: 9, precipitationMm: null });
  expect(result.windows[1]?.[1]?.date).not.toBe(result.windows[1]?.[2]?.date);
});

it("returns a 23-hour local forecast without borrowing neighboring sample hours", async () => {
  const first = Date.parse("2025-03-09T08:00Z");
  const stamps = Array.from({ length: 24 }, (_, i) => new Date(first + i * hour).toISOString());
  const unavailable = async (): Promise<never> => {
    throw new Error("fixture");
  };
  const readers: WeeklyReaders = {
    liveModel: async () => ({
      family: "open-meteo",
      retrievedAt: stamps[10]!,
      captureId: null,
      body: JSON.stringify({ hourly: { time: stamps, temperature_2m_gfs_seamless: stamps.map((_, i) => i) } }),
    }),
    liveNws: unavailable,
    saved: unavailable,
  };
  const place = { latitude: 44.05, longitude: -121.3, timezone: "America/Los_Angeles" };
  const now = new Date(stamps[10]!);
  const result = await weeklyForecastEvolution(null, place, now, readers, 10, { date: "2025-03-09", source: "gfs_seamless" });
  expect(result.sources[0]?.current?.detail?.starts).toEqual(stamps.slice(0, 23));
  expect(result.sources[0]?.current?.detail?.windows[6]?.at(-1)).toMatchObject({ expectedHours: 5, high: 22, low: 18 });
  await expect(weeklyForecastEvolution(null, place, now, readers, 10, { date: "2030-01-01", source: "gfs_seamless" })).rejects.toThrow(
    /choose a forecast day/i,
  );
});
