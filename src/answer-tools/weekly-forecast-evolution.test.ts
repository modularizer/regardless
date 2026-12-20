import { expect, it } from "vitest";
import { appendCapture, captureRecord, locationKey } from "../archive/snapshots.js";
import { Database } from "../storage/database.js";
import { weeklyForecastEvolution, readWeeklySaved, type WeeklyPayload, type WeeklyReaders } from "./weekly-forecast-evolution.js";
import { parseWeatherComponent } from "./weather-components.js";

const location = { latitude: 44.3169, longitude: -121.4422, timezone: "America/Los_Angeles" };
const asOf = new Date("2025-03-08T19:00:00.000Z");
function hourly(key: string, start: string, length: number, temp: number, missing = -1): string {
  const initial = Date.parse(start);
  return JSON.stringify({
    hourly: {
      time: Array.from({ length }, (_, i) => new Date(initial + i * 3_600_000).toISOString()),
      [key]: Array.from({ length }, (_, i) => (i === missing ? null : temp)),
    },
  });
}
const models = (temp: number, missing = -1) => hourly("temperature_2m_gfs_seamless", "2025-03-08T08:00Z", 168, temp, missing);
const primaryLive: WeeklyPayload = { family: "open-meteo", captureId: null, retrievedAt: asOf.toISOString(), body: models(2, 24) };
const earlier: WeeklyPayload = {
  family: "open-meteo",
  captureId: "archive first",
  retrievedAt: "2025-03-07T12:00:00.000Z",
  body: models(0),
};
const unavailable = async (): Promise<never> => {
  throw new Error("upstream unavailable");
};
function fixtures(saved: WeeklyPayload[] = [], current = primaryLive): WeeklyReaders {
  return { liveModel: async () => current, liveNws: unavailable, saved: async () => ({ snapshots: saved, unreadable: 0 }) };
}
it("keeps seven place-local dates and does not report partial daily highs through DST", async () => {
  const result = await weeklyForecastEvolution(null, location, asOf, fixtures());
  expect(result.days.map((day) => day.date)).toEqual([
    "2025-03-08",
    "2025-03-09",
    "2025-03-10",
    "2025-03-11",
    "2025-03-12",
    "2025-03-13",
    "2025-03-14",
  ]);
  expect(result.days.map((day) => day.expectedHours)).toEqual([24, 23, 24, 24, 24, 24, 24]);
  expect(result.sources[0]?.current?.days[0]).toMatchObject({ date: "2025-03-08", high: 2, availableHours: 24, expectedHours: 24 });
  expect(result.sources[0]?.current?.days[1]).toMatchObject({ date: "2025-03-09", high: null, availableHours: 22, expectedHours: 23 });
  expect(result.sources[0]?.history).toEqual([]);
  expect(result.notices.join(" ")).toMatch(/archive is off/);
  expect(result.notices.join(" ")).toMatch(/Weather.gov did not provide/);
  expect(() => parseWeatherComponent(result.sources[0]?.timeline)).not.toThrow();
});
it("preserves a distinct named source and uses a 25-hour fall-back day", async () => {
  const now = new Date("2025-11-02T17:00:00.000Z");
  const samples = Array.from({ length: 25 }, (_, i) => ({
    startTime: new Date(Date.parse("2025-11-02T07:00Z") + i * 3_600_000).toISOString(),
    temperature: 32,
    temperatureUnit: "F",
  }));
  const source: WeeklyPayload = {
    family: "weather-gov",
    captureId: null,
    retrievedAt: now.toISOString(),
    body: JSON.stringify({ properties: { updateTime: "2025-11-02T12:00:00Z", periods: samples } }),
  };
  const result = await weeklyForecastEvolution(null, location, now, {
    liveModel: unavailable,
    liveNws: async () => source,
    saved: unavailable,
  });
  expect(result.sources.map((s) => s.id)).toEqual(["weather-gov"]);
  expect(result.days[0]?.expectedHours).toBe(25);
  expect(result.sources[0]?.current?.issuedAt).toBe("2025-11-02T12:00:00.000Z");
  expect(result.sources[0]?.current?.days[0]).toMatchObject({ high: 0, availableHours: 25 });
  expect(result.sources[0]?.current?.days[1]?.high).toBeNull();
});

it("rejects bad place coordinates and unknown timezones", async () => {
  await expect(weeklyForecastEvolution(null, { ...location, latitude: false }, asOf, fixtures())).rejects.toThrow(/valid coordinates/);
  await expect(weeklyForecastEvolution(null, { ...location, timezone: "UTC/unknown" }, asOf, fixtures())).rejects.toThrow(
    /valid place timezone/,
  );
});
const dbURL = process.env.RASTER_TEST_DATABASE_URL;
it.skipIf(!dbURL)("reads immutable raw versions and compares only snapshots from the exact location before as-of", async () => {
  const db = new Database(dbURL!);
  try {
    const snapshot = captureRecord(earlier.body, earlier.retrievedAt);
    expect(await appendCapture(db, location, snapshot)).toBe(true);
    expect(await appendCapture(db, location, { ...snapshot, retrievedAt: "2025-03-07T13:30:00.000Z" })).toBe(false);
    const { rows: receipts } = await db.pool.query<{ reused: boolean; version_id: string }>(
      "SELECT reused,version_id::text FROM forecast_version_receipts WHERE owner_id='self-hosted' AND location_key=$1 ORDER BY reused",
      [locationKey(location)],
    );
    expect(receipts.map((r) => r.reused)).toEqual([false, true]);
    expect(new Set(receipts.map((r) => r.version_id)).size).toBe(1);
    const unauthorized = await db.pool.query("SELECT * FROM archived_forecast_versions('other-owner',$1,$2,$3,$4,NULL,8)", [
      locationKey(location),
      new Date("2025-03-08T00:00:00Z"),
      new Date("2025-03-16T00:00:00Z"),
      asOf,
    ]);
    expect(unauthorized.rows).toEqual([]);

    const future = captureRecord(models(45), "2025-03-09T00:00:00.000Z");
    expect(await appendCapture(db, location, future)).toBe(true);
    const elsewhere = { ...location, latitude: location.latitude + 0.05 };
    expect(await appendCapture(db, elsewhere, captureRecord(models(-21), earlier.retrievedAt))).toBe(true);
    // Default real SQL/decompression with injected live calls from the real adapter registry.
    const result = await weeklyForecastEvolution(db, location, asOf, { ...fixtures(), saved: readWeeklySaved });
    const gfs = result.sources.find((source) => source.id === "gfs_seamless");
    expect(gfs?.history).toHaveLength(1);
    expect(gfs?.history[0]?.retrievedAt).toBe(earlier.retrievedAt);
    expect(gfs?.history[0]?.days[0]?.high).toBe(0);
    expect(gfs?.current?.days[0]?.high).toBe(2);
    expect(gfs?.comparisonByDay["2025-03-08"]?.forecasts.map((row) => row.value)).toEqual([0, 2]);
    expect(() => parseWeatherComponent(gfs?.comparisonByDay["2025-03-08"])).not.toThrow();
  } finally {
    await db.close();
  }
});

it("uses only reported apparent temperature for the feels-like high and saved revisions", async () => {
  const feel = (value: number, missing = -1) => hourly("apparent_temperature_gfs_seamless", "2025-03-08T08:00Z", 168, value, missing);
  type Payload = { hourly: Record<string, unknown> };
  const body = (value: number, missing = -1) => {
    const air = JSON.parse(models(23)) as Payload;
    air.hourly.apparent_temperature_gfs_seamless = (JSON.parse(feel(value, missing)) as Payload).hourly.apparent_temperature_gfs_seamless;
    return JSON.stringify(air);
  };
  const captures = [
    earlier,
    { ...earlier, captureId: "feel capture", retrievedAt: "2025-03-07T13:00:00.000Z", body: body(-5) },
    { ...earlier, captureId: "not a feels-like source", family: "weather-gov" as const, body: "{}" },
  ];
  const readers = fixtures(captures);
  let requested: string | undefined;
  readers.liveModel = async (_place, _date, metric) => {
    requested = metric;
    return { ...primaryLive, body: body(-1, 24) };
  };
  readers.liveNws = async () => {
    throw new Error("Must not call NWS for this metric");
  };
  const result = await weeklyForecastEvolution({} as Database, { ...location, metric: "apparentTemperature" }, asOf, readers);
  expect(requested).toBe("apparentTemperature");
  expect(result).toMatchObject({
    metric: "apparentTemperature",
    metricLabel: "Feels-like temperature",
    dailyHighLabel: "Feels-like daily high",
  });
  expect(result.sources.map((source) => source.id)).toEqual(["gfs_seamless"]);
  const source = result.sources[0];
  expect(source?.history.map((v) => v.captureId)).toEqual(["feel capture"]);
  expect(source?.current?.days[1]).toMatchObject({ high: null, availableHours: 22, expectedHours: 23 });
  expect(source?.comparisonByDay["2025-03-08"]?.forecasts.map((f) => f.value)).toEqual([-5, -1]);
  expect(result.notices.join(" ")).not.toMatch(/Weather.gov did not provide|could not be decoded/);
  await expect(weeklyForecastEvolution(null, { ...location, metric: "humidity" }, asOf, readers)).rejects.toThrow(/feels-like temperature/);
});
