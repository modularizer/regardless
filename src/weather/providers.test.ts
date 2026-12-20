/** Each adapter keeps its source's own times, units and gaps; nothing is filled in for a missing field. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { era5, metNorway, openMeteo, parseHourly, parseStation, places, singleRun } from "./providers.js";

const q = { latitude: 44.0582, longitude: -121.3153, timezone: "UTC", date: "2026-03-10", metric: "temperature_2m" as const };
const respond = (body: unknown) => {
  const fetcher = vi.fn((_url: URL) => Promise.resolve(typeof body === "string" ? new Response(body) : Response.json(body)));
  vi.stubGlobal("fetch", fetcher);
  return () => fetcher.mock.calls[0]![0].searchParams;
};
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-10T12:00:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("hourly normalization", () => {
  it("drops impossible weather fields but keeps the measured value", () => {
    const row = (cloud: number, rain: number, chance: number, wind: number, from: number, gust: number) => ({
      time: ["2026-03-10T00:00"],
      t: [4],
      weather_code_x: [12],
      cloud_cover_x: [cloud],
      precipitation_x: [rain],
      precipitation_probability_x: [chance],
      wind_speed_10m_x: [wind],
      wind_direction_10m_x: [from],
      wind_gusts_10m_x: [gust],
    });
    const time = "2026-03-10T00:00:00.000Z";
    expect(parseHourly(row(-1, -1, -1, -1, -1, -1), "t", "weather_code_x")).toEqual([{ time, value: 4 }]);
    expect(parseHourly(row(101, 0, 101, 0, 361, 0), "t", "weather_code_x")).toEqual([
      { time, value: 4, weather: { precipitationMm: 0, windKmh: 0, gustKmh: 0 } },
    ]);
    expect(parseHourly(row(100, 0, 100, 0, 360, 0), "t", "weather_code_x")[0]?.weather).toMatchObject({
      cloudPercent: 100,
      precipitationProbability: 100,
      windFromDegrees: 0,
    });
  });
});

describe("Open-Meteo", () => {
  it("labels a live forecast without a lead and an archived one with each fixed lead", async () => {
    const hourly = {
      time: ["2026-03-10T00:00", "2026-03-11T00:00"],
      temperature_2m_gfs_seamless: [3, 9],
      temperature_2m_previous_day2_gfs_seamless: [1, 9],
    };
    const sent = respond({ hourly });
    const live = (await openMeteo(q, false)).filter((s) => s.points.length);
    expect(sent().get("start_date")).toBe("2026-03-09");
    expect(live).toMatchObject([{ id: "gfs_seamless", kind: "forecast", leadDays: null, issuedAt: null, points: [{ value: 3 }] }]);
    respond({ hourly });
    const past = (await openMeteo(q, true)).filter((s) => s.points.length);
    expect(past).toMatchObject([{ kind: "archived-lead", leadDays: 2, points: [{ value: 1 }] }]);
  });
  it("records the initialization of a single run and asks only long-range models for long horizons", async () => {
    const run = "2026-03-09T06:00:00.000Z";
    const sent = respond({ hourly: { time: ["2026-03-10T00:00"], temperature_2m_icon_global: [7] } });
    const rows = await singleRun(q, run);
    expect(sent().get("run")).toBe("2026-03-09T06:00");
    expect(rows.filter((s) => s.points.length)).toMatchObject([
      { id: "icon_seamless", kind: "archived-run", initializedAt: run, issuedAt: null },
    ]);
    const long = respond({ hourly: {} });
    expect(await singleRun(q, run, 12)).toHaveLength(2);
    expect(long().get("models")).toBe("gfs_global,ecmwf_ifs");
  });
  it("never asks ERA5 for a day that has not finished", async () => {
    const recent = respond({ hourly: { time: ["2026-03-10T00:00"], temperature_2m: [2] } });
    expect(await era5(q)).toMatchObject({ kind: "reanalysis", points: [{ value: 2 }] });
    expect(recent().get("end_date")).toBe("2026-03-09");
    const older = respond({ hourly: {} });
    await era5({ ...q, date: "2026-02-01" });
    expect(older().get("end_date")).toBe("2026-02-02");
  });
});

describe("MET Norway", () => {
  const entry = (time: unknown, details: object, next: object = {}) => ({
    time,
    data: { instant: { details }, next_1_hours: next },
  });
  const timeseries = [
    entry(
      "2026-03-10T06:00:00Z",
      { air_temperature: 5, wind_speed: 10, wind_speed_of_gust: 20, cloud_area_fraction: 50, wind_from_direction: 90 },
      { summary: { symbol_code: "rain_day" }, details: { precipitation_amount: 1.5 } },
    ),
    entry("2026-03-10T07:00:00Z", {}, { summary: { symbol_code: "fair_polartwilight" } }),
    entry("2026-03-10T08:00:00Z", {}, { summary: { symbol_code: "cloudy" } }),
    entry("not a time", { air_temperature: 99 }),
  ];
  it("converts wind to km/h, keeps provider daylight, and leaves gaps as null", async () => {
    respond({ properties: { timeseries } });
    const { points, issuedAt } = await metNorway(q);
    expect(issuedAt).toBeNull();
    expect(points.map((p) => p.value)).toEqual([5, null, null]);
    expect(points[0]?.weather).toEqual({
      condition: "rain",
      cloudPercent: 50,
      precipitationMm: 1.5,
      windKmh: 36,
      windFromDegrees: 90,
      gustKmh: 72,
      daylight: "day",
    });
    expect(points.map((p) => p.weather?.daylight)).toEqual(["day", "twilight", undefined]);
  });
  it("timestamps the next-hour total at the end of its hour", async () => {
    respond({ properties: { timeseries } });
    const { points } = await metNorway({ ...q, latitude: 10, metric: "precipitation" });
    expect(points[0]).toMatchObject({ time: "2026-03-10T07:00:00.000Z", value: 1.5 });
    expect(points[1]?.value).toBeNull();
  });
  it("reports wind as the requested metric", async () => {
    respond({ properties: { timeseries } });
    const { points } = await metNorway({ ...q, latitude: 11, metric: "wind_speed_10m" });
    expect(points.map((p) => p.value)).toEqual([36, null, null]);
  });
});

describe("Saved station CSV parsing", () => {
  const header = "station,valid,tmpc,sknt,p01i\n";
  it("skips other stations and unreadable rows, and converts inches", () => {
    const rows = "PDX,2026-03-10 00:56,1,1,0.10\nRDM,yesterday,1,1,0.10\nRDM,2026-03-10 45:99,1,1,0.10\nRDM\nRDM,2026-03-10 01:56,1,1,0.10";
    expect(parseStation(header + rows, "precipitation", "RDM")).toEqual([{ time: "2026-03-10T01:56:00.000Z", value: 2.54 }]);
  });
  it("keeps the first report when a later one is farther from the hour", () => {
    const rows = "RDM,2026-03-10 00:58,1,1,0\nRDM,2026-03-10 01:20,2,1,0\n";
    expect(parseStation(header + rows, "temperature_2m", "RDM")).toEqual([{ time: "2026-03-10T00:58:00.000Z", value: 1 }]);
  });
});

describe("place search", () => {
  it("returns only complete places and omits absent region parts", async () => {
    const bend = { name: "Bend", latitude: 44.05, longitude: -121.31, timezone: "America/Los_Angeles" };
    respond({
      results: [
        { ...bend, admin1: "Oregon", country: "United States" },
        { ...bend, country: "United States" },
        { ...bend, name: 7 },
        { ...bend, latitude: null },
        { ...bend, longitude: "west" },
        { ...bend, timezone: undefined },
      ],
    });
    expect((await places("Bend")).map((p) => p.region)).toEqual(["Oregon, United States", "United States"]);
  });
});
