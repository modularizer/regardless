import { randomUUID } from "node:crypto";
import { savePersonalWeather } from "../personal-weather/log.js";
import { describe, expect, it } from "vitest";
import { appendCapture, captureRecord } from "../archive/snapshots.js";
import { Database } from "../storage/database.js";
import { currentForecastHistory } from "./current-forecast-history.js";
import type { Series } from "../weather/model.js";

const place = { latitude: 44.05817, longitude: -121.31531, timezone: "America/Los_Angeles" };
const at = new Date("2026-09-23T21:48:15Z");
const withStation = (observedAt: string, value: number) => async (): Promise<Series> => ({
  id: "krdm",
  label: "Redmond airport (KRDM)",
  kind: "station",
  provider: "Iowa Environmental Mesonet",
  leadDays: null,
  issuedAt: null,
  retrievedAt: "2026-09-23T21:48:00Z",
  points: [
    { time: observedAt, value },
    { time: "2026-09-23T21:50:00Z", value: 49 },
  ],
});
it("selects the latest eligible measurement, with no archive fallback", async () => {
  const response = await currentForecastHistory(null, place, at, { station: withStation("2026-09-23T21:33:00Z", 14) });
  expect(response.targetAt).toBe("2026-09-23T21:00:00.000Z");
  expect(response.current).toMatchObject({ kind: "observation", temperature: 14, observedAt: "2026-09-23T21:33:00Z" });
  expect(response.sources).toEqual([]);
  expect(response.notices).toContain("Enable the local forecast archive to compare earlier captures.");
});
it("handles repeated local hours, non-hour offsets, outdated values and invalid locations", async () => {
  const noStation = async () => null;
  const second = await currentForecastHistory(null, place, new Date("2026-11-01T09:30:23Z"), { station: noStation });
  expect(second.targetAt).toBe("2026-11-01T09:00:00.000Z");
  const india = await currentForecastHistory(null, { ...place, timezone: "Asia/Kolkata" }, new Date("2026-09-23T21:48:15Z"), {
    station: noStation,
  });
  expect(india.targetAt).toBe("2026-09-23T21:30:00.000Z");
  expect((await currentForecastHistory(null, place, at, { station: withStation("2026-09-23T19:10:00Z", 14) })).current).toBeNull();
  await expect(currentForecastHistory(null, { ...place, timezone: "invalid" }, at, { station: noStation })).rejects.toMatchObject({
    status: 400,
  });
});
const testDb = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!testDb)("current-vintage pairing with immutable PostgreSQL captures", () => {
  it("keeps zero, excludes later captures and never plots an older observation as actual", async () => {
    const db = new Database(testDb ?? "");
    const fixture = { ...place, latitude: 43.91637, longitude: -121.45122 };
    const archive = async (value: number) =>
      JSON.stringify({ hourly: { time: ["2026-09-23T21:00"], temperature_2m_gfs_seamless: [value] } });
    try {
      await appendCapture(db, fixture, captureRecord(await archive(0), "2026-09-21T19:10:00Z"));
      await appendCapture(db, fixture, captureRecord(await archive(8), "2026-09-22T19:10:00Z"));
      await appendCapture(db, fixture, captureRecord(await archive(9), "2026-09-22T19:10:15Z"));
      await appendCapture(db, fixture, captureRecord(await archive(35), "2026-09-23T21:08:00Z"));
      const live = await currentForecastHistory(db, fixture, at, { station: withStation("2026-09-23T21:17:00Z", 11) });
      expect(live.sources[0]?.component).toMatchObject({ observed: 11, forecasts: [{ value: 0 }, { value: 8 }, { value: 9 }] });
      expect(live.sources[0]?.vintages[2]?.label).toMatch(/#2$/);
      expect(live.sources[0]?.vintages[0]).toMatchObject({
        issuedAt: null,
        validAt: "2026-09-23T21:00:00.000Z",
        retrievedAt: "2026-09-21T19:10:00.000Z",
      });
      const older = await currentForecastHistory(db, fixture, at, { station: withStation("2026-09-23T20:56:00Z", 9) });
      expect(older.current?.temperature).toBe(9);
      expect(older.sources[0]?.component.observed).toBeNull();
    } finally {
      await db.close();
    }
  });
});

it.skipIf(!testDb)("compares reported feels-like with historical model feels-like and ignores air temperature", async () => {
  const db = new Database(testDb ?? "");
  const fixture = { ...place, latitude: 43.91637, longitude: -121.45137 };
  const request = { ...fixture, metric: "apparent_temperature" };
  const neverStation = async () => {
    throw new Error("Station air temperature cannot supply this measure.");
  };
  try {
    await appendCapture(
      db,
      fixture,
      captureRecord(
        JSON.stringify({
          hourly: {
            time: ["2026-09-23T21:00"],
            temperature_2m_gfs_seamless: [7],
            apparent_temperature_gfs_seamless: [0],
          },
        }),
        "2026-09-21T19:10:00Z",
      ),
    );
    expect((await currentForecastHistory(db, request, at, { station: neverStation })).current).toBeNull();
    await savePersonalWeather(db, {
      ...fixture,
      id: randomUUID(),
      kind: "observation",
      notes: "",
      localTime: "2026-09-23T14:20",
      measurements: { temperatureC: 8, apparentTemperatureC: -2 },
    });
    const result = await currentForecastHistory(db, request, at, { station: neverStation });
    expect(result.current).toMatchObject({ temperature: -2, provenance: "reported" });
    expect(result.sources[0]).toMatchObject({ provenance: "model-derived", component: { observed: -2, forecasts: [{ value: 0 }] } });
    expect(result.notices).toEqual([]);
  } finally {
    await db.close();
  }
});
