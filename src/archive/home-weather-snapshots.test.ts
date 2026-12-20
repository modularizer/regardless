import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { Database } from "../storage/database.js";
import { homeSnapshotPlan, readHomeSnapshot } from "./home-weather-snapshots.js";

const place = { latitude: 44.05817, longitude: -121.31531, timezone: "America/Los_Angeles" };
it("keeps location, source, dates and elevation in the key but does not key on a display name", () => {
  const now = new Date("2026-12-19T13:00:00Z");
  const build = (params: Record<string, unknown>) => homeSnapshotPlan("homeForecast", { ...place, ...params }, now)?.key;
  expect(build({ name: "Near me" })).toBe(build({ name: "Bend" }));
  expect(new Set([build({}), build({ latitude: 44.1 }), build({ elevation: 50 }), build({ forecastSource: "icon" })]).size).toBe(4);
  expect(homeSnapshotPlan("homeForecastHistory", { ...place, periodDate: "2026-12-18" }, now)).toBeNull();
  expect(homeSnapshotPlan("homePastWeather", { ...place, count: 366 }, now)).toBeNull();
  expect(homeSnapshotPlan("homeForecastContext", { ...place, kind: "air" }, now)?.key).not.toEqual(
    homeSnapshotPlan("homeForecastContext", { ...place, kind: "marine" }, now)?.key,
  );
});

const connection = process.env.HOME_SNAPSHOT_TEST_DATABASE_URL;
let db: Database;
beforeAll(async () => {
  if (!connection) return;
  db = new Database(connection);
  await db.pool.query(await readFile(new URL("../../db/migrations/0001_initial.sql", import.meta.url), "utf8"));
});
afterAll(async () => {
  await db?.close();
});

it.skipIf(!connection)(
  "persists through Postgres, refreshes the materialized view asynchronously, and serves stale with background refresh",
  async () => {
    const now = new Date();
    const load = vi.fn(async () => ({ days: [{ high: 15 }], retrievedAt: new Date().toISOString() }));
    const read = (at = now) => readHomeSnapshot(db, "homeForecast", place, at, load);
    await expect(read()).resolves.toMatchObject({ days: [{ high: 15 }] });
    await expect(read()).resolves.toMatchObject({ days: [{ high: 15 }] });
    expect(load).toHaveBeenCalledTimes(1);
    const key = homeSnapshotPlan("homeForecast", place, now)!.key;
    await vi.waitFor(async () => {
      const table = await db.pool.query("SELECT payload FROM public.home_weather_snapshots WHERE cache_key=$1", [key]);
      expect(table.rows[0]?.payload).toMatchObject({ days: [{ high: 15 }] });
    });
    load.mockResolvedValue({ days: [{ high: 18 }], retrievedAt: new Date().toISOString() });
    const staleDate = new Date(Math.ceil((+now + 6 * 60_000) / 1000) * 1000);
    await expect(read(staleDate)).resolves.toMatchObject({ days: [{ high: 15 }], stale: true });
    await vi.waitFor(async () => {
      expect(await read(now)).toMatchObject({ days: [{ high: 18 }] });
    });
    expect(load).toHaveBeenCalledTimes(2);
    // The asynchronous second refresh must also be finished before closing the test database.
    await vi.waitFor(async () => {
      const table = await db.pool.query("SELECT payload FROM public.home_weather_snapshots WHERE cache_key=$1", [key]);
      expect(table.rows[0]?.payload).toMatchObject({ days: [{ high: 18 }] });
    });
  },
);
