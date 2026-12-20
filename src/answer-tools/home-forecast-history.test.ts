import { describe, expect, it } from "vitest";
import { capturedLongLeadRows, homeForecastHistory, hourlyLeadRows, leadHistoryRows, localPeriodStarts } from "./home-forecast-history.js";

const times = Array.from({ length: 73 }, (_, i) => new Date(Date.parse("2026-03-08T00:00:00Z") + i * 3_600_000).toISOString());
const hourly = {
  time: times,
  temperature_2m_previous_day1: times.map((_, i) => i - 15),
  temperature_2m_previous_day2_gfs_seamless: times.map(() => -1),
  rain_previous_day1: times.map(() => 0.3),
  showers_previous_day1: times.map(() => 0.1),
  snowfall_previous_day1: times.map(() => 0.2),
  precipitation_previous_day1: times.map((_, i) => (i === 7 ? 9 : 1)),
  cloud_cover_previous_day1: times.map(() => 83),
  wind_speed_10m_previous_day1: times.map(() => 25),
  wind_gusts_10m_previous_day1: times.map(() => 46),
  weather_code_previous_day1: times.map(() => 63),
};
describe("Home forecast history", () => {
  it("aligns columns by local valid date, including the 23-hour DST day", () => {
    const rows = leadHistoryRows({ hourly }, ["2026-03-08", "2026-03-09"], "America/Los_Angeles", new Date("2026-03-10"));
    expect(rows.map((row) => row.lead)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(rows[0]?.days[0]).toMatchObject({
      date: "2026-03-08",
      high: 15,
      low: -7,
      precipitationMm: 23,
      rainMm: 9.2,
      snowfallCm: 4.6,
      availableHours: 23,
      recap: { meanCloudPercent: 83, windKmh: 25, gustKmh: 46, condition: "rain" },
    });
    expect(rows[1]?.days[0]).toMatchObject({ high: -1, precipitationMm: null });
    expect(rows[6]?.days[0]).toMatchObject({ high: null, low: null, precipitationMm: null });
  });
  it("graphs original lead hours with separate rain and snowfall and no invented zeroes", () => {
    const data = { ...hourly, rain_previous_day1: times.map((_, i) => i === 9 ? 2.9 : null) };
    const rows = leadHistoryRows({ hourly: data }, ["2026-03-08"], "America/Los_Angeles", new Date("2026-03-10"));
    const first = rows[0]?.days[0]?.hourly;
    expect(first).toHaveLength(23);
    expect(first?.[0]).toEqual([-7, 3, 0.2, 25]); // Rain for midnight to 1am comes from the second stamp.
    expect(first?.[1]).toEqual([-6, null, 0.2, 25]);
    expect(rows[1]?.days[0]?.hourly?.[0]).toEqual([-1, null, null, null]);
  });
  it("does not fill a lead when a future run would be needed", () => {
    const dates = ["2026-03-09"];
    const rows = leadHistoryRows({ hourly }, dates, "America/Los_Angeles", new Date("2026-03-08T08:00:00Z"));
    expect(rows[0]?.days[0]).toMatchObject({ high: null, precipitationMm: null, recap: null });
    expect(rows[1]?.days[0]).toMatchObject({ high: -1 });
  });
  it("validates a history range before querying weather sources", async () => {
    await expect(
      homeForecastHistory({ latitude: 44, longitude: -121, timezone: "America/Los_Angeles", end: "2026-02-30" }, new Date("2026-03-09")),
    ).rejects.toThrow("ending date");
  });
});

describe("Subdaily forecast history", () => {
  it("uses real hourly slots through both daylight-saving transitions", () => {
    expect(localPeriodStarts("2026-03-08", "America/Los_Angeles")).toHaveLength(23);
    expect(localPeriodStarts("2026-11-01", "America/Los_Angeles")).toHaveLength(25);
  });
  it("never shows a forecast period from a run not yet made", () => {
    const starts = localPeriodStarts("2026-03-09", "America/Los_Angeles");
    const rows = hourlyLeadRows({ hourly }, starts, 6, new Date("2026-03-08T15:00:00Z"));
    expect(rows[0]?.days).toHaveLength(1);
    expect(rows[0]?.hourly?.[6]).toEqual([22, 0.4, 0.2, 25]);
    expect(rows[0]?.hourly?.[8]).toEqual([null, null, null, null]);
    expect(rows[0]?.days[0]).toMatchObject({ date: starts[0], expectedHours: 6, recap: { condition: "rain", windKmh: 25 } });
    expect(rows[1]?.days).toHaveLength(4);
    const singleHour = hourlyLeadRows({ hourly }, starts, 1, new Date("2026-03-10T08:00:00Z"));
    expect(singleHour[0]?.days).toHaveLength(24);
    expect(singleHour[0]?.days[0]).toMatchObject({ date: starts[0], availableHours: 1, expectedHours: 1 });
  });
});

it("puts saved forecasts on the exact local capture-day lead without inventing a vintage", () => {
  const body = Buffer.from(
    JSON.stringify({
      daily: {
        time: ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"],
        temperature_2m_max: [5, 6, 7, 8],
        weather_code: [0, 1, 61, 71],
      },
    }),
  );
  const rows = capturedLongLeadRows(
    [{ retrievedAt: "2026-12-17T04:00:00Z", body }],
    ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"],
    "America/Los_Angeles",
    new Date("2026-12-17T16:00:00Z"),
    "auto",
  );
  expect(rows.map((row) => [row.lead, row.days.map((day) => day.date)])).toEqual([
    [8, ["2026-12-24"]],
    [9, ["2026-12-25"]],
    [10, ["2026-12-26"]],
  ]);
  expect(rows[2]?.days[0]).toMatchObject({ capturedAt: "2026-12-17T04:00:00Z", recap: { condition: "rain" } });
});
