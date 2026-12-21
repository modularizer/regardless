import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, test, vi } from "vitest";
import { localWeatherStatistics, parseWeatherStatistics } from "../../public/weather-statistics.js";
import { dailyWeatherSchema } from "../../scripts/browser-weather-sql.mjs";
import { dailyAggregateGaps, parseDailyAggregate, runDailyAggregate, saveWeatherDays } from "./daily-weather-index.js";

const seam = vi.hoisted(() => ({ database: null }));
vi.mock("./daily-weather-database.js", () => ({ dailyWeatherDatabase: () => seam.database }));

test("the shared PostgreSQL aggregate runs in embedded Postgres with explicit coverage", async () => {
  const db = await PGlite.create();
  try {
    const migration = await readFile(new URL("../../db/migrations/0001_initial.sql", import.meta.url), "utf8");
    await db.exec(dailyWeatherSchema(migration));
    seam.database = { pool: db, transaction: (work) => db.transaction(work) };
    const today = "2026-12-20";
    const found = localWeatherStatistics("hottest day last year", today);
    expect(found.path).toBe("/stats/max/high/f/past/last-year");
    const { operation, field, from, until, estimate } = parseWeatherStatistics(found.path, today);
    const plan = parseDailyAggregate(JSON.stringify({ operation, field, from, until, estimate }), "2026-12-19");
    expect(plan).toMatchObject({ from: "2025-01-01", until: "2025-12-31", estimate: false });
    const place = { latitude: 44.05, longitude: -121.32, timezone: "America/Los_Angeles" };
    expect(await dailyAggregateGaps(place, plan)).toEqual([{ field: "high", from, until }]);
    expect(await runDailyAggregate(place, plan)).toMatchObject({ value: null, comparable: 0 });
    await saveWeatherDays(place, "station:temperature:high:v1", from, until, null, [
      { date: "2025-07-03", high: 40, kind: "station", source: "Fixture station" },
      { date: "2025-07-02", high: 40, kind: "station", source: "Fixture station" },
      { date: "2025-02-01", high: 18, kind: "station", source: "Fixture station" },
    ]);
    await saveWeatherDays(place, "estimate:era5:v1", from, until, null, [
      { date: "2025-07-04", high: 50, kind: "estimate", source: "Fixture estimate" },
    ]);
    expect(await dailyAggregateGaps(place, plan)).toEqual([]);
    expect(await runDailyAggregate(place, plan)).toMatchObject({
      value: 40, date: "2025-07-02", source: "Fixture station", comparable: 3, days: 365,
    });
    expect(await runDailyAggregate(place, { ...plan, estimate: true })).toMatchObject({
      value: 50, date: "2025-07-04", source: "Fixture estimate", comparable: 1, days: 365,
    });
  } finally {
    seam.database = null;
    await db.close();
  }
});
