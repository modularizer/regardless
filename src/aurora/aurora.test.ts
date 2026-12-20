import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { captureAuroraForecast, listAuroraForecasts } from "./archive.js";
import { auroraCell, getAuroraForecast, parseAuroraGrid } from "./provider.js";
const body = JSON.stringify({
  "Observation Time": "2026-12-16T22:11:00Z",
  "Forecast Time": "2026-12-16T22:42:00Z",
  "Data Format": "[Longitude, Latitude, Aurora]",
  type: "MultiPoint",
  coordinates: Array.from({ length: 65160 }, (_, i) => [Math.floor(i / 181), (i % 181) - 90, Math.floor(i / 181) === 180 ? 99 : 0]),
});
const point = { latitude: 44.1, longitude: 179.9 };
describe("NOAA OVATION", () => {
  it("validates primary coordinates and input/valid timestamps without inventing a visibility chance", async () => {
    const result = await getAuroraForecast(point, async () => ({ body, retrievedAt: "2026-12-16T22:15:00Z" }));
    expect(result.forecast).toMatchObject({
      cell: { latitude: 44, longitude: -180 },
      overheadModelPct: 99,
      observedInputAt: "2026-12-16T22:11:00.000Z",
      validAt: "2026-12-16T22:42:00.000Z",
      retrievedAt: "2026-12-16T22:15:00.000Z",
      issuedAt: null,
    });
    expect(auroraCell({ latitude: 44, longitude: -180 })).toEqual(auroraCell(point));
    expect(() => parseAuroraGrid(body.replace("[0,-89,0]", "[0,-90,0]"))).toThrow("malformed");
    expect(() => parseAuroraGrid(body.replace("[0,-89,0]", "[0,-89,101]"))).toThrow("malformed");
  });
});
const connection = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!connection)("aurora PostgreSQL archive", () => {
  it("keeps exact payload plus separate actual retrievals, samples selected cells, and filters by both times", async () => {
    const db = new Database(connection ?? "");
    const reader = (retrievedAt: string) => async () => ({ body, retrievedAt });
    try {
      const start = "2026-12-16T22:15:00Z";
      const [one, retry] = await Promise.all([
        captureAuroraForecast(db, point, reader(start)),
        captureAuroraForecast(db, point, reader(start)),
      ]);
      expect(one.id).toEqual(retry.id);
      const second = await captureAuroraForecast(db, point, reader("2026-12-16T22:18:00Z"));
      expect(second.id).not.toBe(one.id);
      const list = await listAuroraForecasts(db, {
        latitude: 0,
        longitude: 0,
        from: "2026-12-16T22:40:00Z",
        retrievedFrom: "2026-12-16T22:17:00Z",
      });
      expect(list.forecasts).toHaveLength(1);
      expect(list.forecasts[0]).toMatchObject({ id: second.id, forecast: { cell: { latitude: 0, longitude: 0 }, overheadModelPct: 0 } });
      const { rows } = await db.pool.query(
        "SELECT count(*)::int AS count,bool_and(body_gzip IS NOT NULL) AS compressed FROM aurora_forecast_payloads",
      );
      expect(rows).toEqual([{ count: 1, compressed: true }]);
    } finally {
      await db.close();
    }
  });
});
