import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { appendCapture } from "../archive/snapshots.js";
import { Database } from "../storage/database.js";
import { saveHouseholdProfile } from "../storage/household.js";
import { withPersonalOwner } from "../storage/personal-scope.js";
import { nwsSource } from "../weather/nws.js";
import {
  createForecastChangeWatch,
  listForecastChangeNotices,
  listForecastChangeWatches,
  parseForecastChangeWatch,
  runForecastChangeWatches,
  stopForecastChangeWatch,
} from "./forecast-change-watches.js";

const start = new Date("2026-01-12T14:00:00Z");
const targetAt = "2026-01-12T18:00:00Z",
  place = { latitude: 46.1232, longitude: -121.7736 };
const config = { ...place, targetAt, thresholdC: 3 };
const instant = (minutes: number) => new Date(start.getTime() + minutes * 60_000);

it("only accepts bounded temperature thresholds, UTC whole hours, and future targets in range", () => {
  expect(parseForecastChangeWatch(config, start)).toEqual({ ...config, targetAt: "2026-01-12T18:00:00.000Z" });
  for (const patch of [
    { targetAt: "2026-01-12T14:00:00Z" },
    { targetAt: "2026-01-12T18:30:00Z" },
    { targetAt: "2026-01-32T18:00:00Z" },
    { targetAt: "2026-01-28T18:00:00Z" },
    { targetAt: "2026-01-12T18:00:00-08:00" },
    { latitude: 91 },
    { thresholdC: 0 },
    { thresholdC: "3" },
    { thresholdC: 100 },
    { ownerId: "other" },
  ])
    expect(() => parseForecastChangeWatch({ ...config, ...patch }, start)).toThrow();
});

const dbUrl = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!dbUrl)("forecast-change PostgreSQL archive and outbox", () => {
  it("ignores pre-opt-in history, filters sources/gaps/stale reports, isolates profiles and records one durable notice", async () => {
    const db = new Database(dbUrl!);
    const primary = "self-hosted";
    const secondary = await saveHouseholdProfile(db, { name: "Forecast fixture", relationship: "other" });
    async function capture(retrieved: number, temp: number | null, issued = retrieved - 1, location = place, valid = targetAt) {
      const body = JSON.stringify({
        properties: { updateTime: instant(issued).toISOString(), periods: [{ startTime: valid, temperatureUnit: "C", temperature: temp }] },
      });
      const hash = createHash("sha256").update(body).digest("hex");
      await appendCapture(
        db,
        location,
        { body, sourceSha: hash, forecastSha: hash, retrievedAt: instant(retrieved).toISOString(), first: valid, last: valid },
        nwsSource,
      );
    }
    try {
      await capture(-120, 5);
      await capture(-40, 18);
      await capture(-10, 22);
      const me = await createForecastChangeWatch(db, config, start);
      expect(me.baselineReady).toBe(true);
      expect((await createForecastChangeWatch(db, config, start)).id).toBe(me.id);
      const other = await withPersonalOwner(secondary.id, () => createForecastChangeWatch(db, config, start));
      expect(other.id).not.toBe(me.id);
      expect((await listForecastChangeWatches(db)).map((w) => w.id)).toContain(me.id);
      expect((await withPersonalOwner(secondary.id, () => listForecastChangeWatches(db))).map((w) => w.id)).not.toContain(me.id);
      await expect(withPersonalOwner(secondary.id, () => stopForecastChangeWatch(db, me.id, instant(1)))).rejects.toMatchObject({
        status: 404,
      });
      await withPersonalOwner(secondary.id, () => stopForecastChangeWatch(db, other.id, instant(1)));
      expect((await runForecastChangeWatches(db, instant(2))).notices).toBe(0);
      await capture(5, 26, 4, { ...place, longitude: -121.77 }); // unrelated coordinates
      await capture(10, null); // missing stays missing, not zero
      await capture(15, 15, -15); // stale provider issue; latest baseline was issued at -11
      await capture(20, 22.5); // small change, new valid baseline
      await capture(30, 14.5); // significant, against the immediately preceding comparable forecast
      const ticks = await Promise.all([runForecastChangeWatches(db, instant(35)), runForecastChangeWatches(db, instant(35))]);
      expect(ticks.reduce((sum, tick) => sum + tick.notices, 0)).toBe(1);
      const allMe = await withPersonalOwner(primary, () => listForecastChangeNotices(db));
      const mine = allMe.filter((n) => n.watchId === me.id);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({
        source: "Weather.gov",
        unit: "°C",
        changeC: -8,
        previous: { value: 22.5, retrievedAt: instant(20).toISOString(), issuedAt: instant(19).toISOString() },
        current: { value: 14.5, retrievedAt: instant(30).toISOString(), issuedAt: instant(29).toISOString() },
      });
      expect(await withPersonalOwner(secondary.id, () => listForecastChangeNotices(db))).toHaveLength(0);
      expect((await runForecastChangeWatches(db, instant(36))).notices).toBe(0);
      const event = await db.pool.query(
        "SELECT owner_id,event_type FROM domain_events JOIN event_outbox USING(event_id) WHERE correlation_id=$1",
        [me.id],
      );
      expect(event.rows).toEqual([{ owner_id: "self-hosted", event_type: "forecast.change-significant" }]);
    } finally {
      await db.close();
    }
  });
});
