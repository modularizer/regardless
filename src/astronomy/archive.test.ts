import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { listAstronomyDays, saveAstronomyDay } from "./archive.js";

const connection = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!connection)("private daily astronomy archive", () => {
  it("records one immutable snapshot per timezone, location, day and version and retains saved time", async () => {
    const db = new Database(connection ?? "");
    try {
      const q = { latitude: -42.123452, longitude: 171.947781, timezone: "Pacific/Auckland", date: "2026-12-16" };
      const range = { ...q, startDate: "2026-12-16", endDate: "2026-12-17" };
      const [first, retry] = await Promise.all([saveAstronomyDay(db, q), saveAstronomyDay(db, q)]);
      expect(retry).toEqual(first);
      const second = await saveAstronomyDay(db, { ...q, date: range.endDate });
      expect((await listAstronomyDays(db, range)).entries).toEqual([second, first]);
      expect((await listAstronomyDays(db, { ...range, timezone: "UTC" })).entries).toEqual([]);
      await expect(listAstronomyDays(db, { ...range, endDate: "2028-12-17" })).rejects.toThrow("366 days");
      const event = await db.pool.query("SELECT event_type AS type,payload FROM domain_events WHERE aggregate_id=$1", [first.id]);
      expect(event.rows).toEqual([
        { type: "astronomy.day.saved", payload: { astronomyId: first.id, algorithmVersion: first.day.algorithmVersion } },
      ]);
    } finally {
      await db.close();
    }
  });
});
