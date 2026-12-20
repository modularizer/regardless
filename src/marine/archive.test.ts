import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { captureMarineForecast, captureNoaaMarine, getMarineCapture, listMarineCaptures } from "./archive.js";

const connection = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!connection)("marine PostgreSQL archive", () => {
  it("retains separate receipts across A→B→A, stores compressed payloads, and replays snapshots without network", async () => {
    const db = new Database(connection ?? "");
    try {
      const place = { latitude: 41.289912, longitude: -124.512346 },
        date = "2026-12-16";
      const hours = Array.from({ length: 24 }, (_, i) => date + "T" + String(i).padStart(2, "0") + ":00");
      const source = (height: number, retrievalDay: string) => async () => ({
        retrievedAt: retrievalDay + "T03:00:00.000Z",
        body: JSON.stringify({
          ...place,
          utc_offset_seconds: 0,
          hourly_units: { wave_height: "m" },
          hourly: { time: hours, wave_height: hours.map(() => height) },
        }),
      });
      const [first, retry] = await Promise.all([
        captureMarineForecast(db, place, source(2, date)),
        captureMarineForecast(db, place, source(2, date)),
      ]);
      const second = await captureMarineForecast(db, place, source(3, "2026-12-17"));
      const third = await captureMarineForecast(db, place, source(2, "2026-12-18"));
      expect(first).toEqual(retry);
      expect(third.sourceSha256).toBe(first.sourceSha256);
      expect(second.sourceSha256).not.toBe(first.sourceSha256);
      const { captures } = await listMarineCaptures(db, { source: "open-meteo-marine", ...place });
      expect(captures.map((c) => c.id)).toEqual([third.id, second.id, first.id]);
      expect(captures[0]).toMatchObject({
        firstValidAt: date + "T00:00:00.000Z",
        issuedAt: null,
        datum: "global-mean-sea-level",
        query: { source: "open-meteo-marine", latitude: 41.2899, longitude: -124.5123, days: 7 },
      });
      expect(await getMarineCapture(db, first.id)).toEqual(first);
      const rows = await db.pool.query(
        `SELECT body IS NULL AS compressed, octet_length(body_gzip) bytes FROM marine_capture_payloads
        WHERE source='open-meteo-marine' AND sha256 IN ($1,$2)`,
        [first.sourceSha256, second.sourceSha256],
      );
      expect(rows.rows).toHaveLength(2);
      expect(rows.rows.every((r) => r.compressed && r.bytes > 20)).toBe(true);
      const events = await db.pool.query("SELECT aggregate_id FROM domain_events WHERE aggregate_id = ANY($1::text[])", [
        [first.id, second.id, third.id],
      ]);
      expect(events.rows).toHaveLength(3);
    } finally {
      await db.close();
    }
  });

  it("retains tide prediction station metadata independently from the main source response", async () => {
    const db = new Database(connection ?? "");
    try {
      const station = "9435380",
        date = "2026-12-16",
        retrievedAt = date + "T22:50:00.000Z";
      const selected = await captureNoaaMarine(db, { station, date, product: "predictions" }, async (url) => ({
        retrievedAt,
        body: JSON.stringify(
          url.pathname.endsWith(".json")
            ? { stations: [{ id: station, name: "South Beach", lat: 44.6254, lng: -124.0449 }] }
            : { predictions: [{ t: date + " 11:07", v: "-0.3", type: "L" }] },
        ),
      }));
      expect(await getMarineCapture(db, selected.id)).toEqual(selected);
      expect((await listMarineCaptures(db, { source: "noaa-coops", station, product: "water_level" })).captures).toEqual([]);
      const list = await listMarineCaptures(db, { source: "noaa-coops", station });
      expect(list.captures[0]).toMatchObject({
        id: selected.id,
        kind: "forecast",
        datum: "MLLW",
        station: { id: station, name: "South Beach" },
      });
    } finally {
      await db.close();
    }
  });
});
