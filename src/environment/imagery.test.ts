import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { inspectImage } from "../webcams/images.js";
import { rasterDay, rasterFrames, readRaster, saveRaster } from "./imagery.js";

const path = "/tmp/test/frames.json";
const observation = {
  productId: "satellite-ir",
  label: "Infrared satellite",
  credit: "Test fixture",
  kind: "observation",
  bbox: [170, 10, -160, 60],
  validAt: "2026-03-09T05:00:00Z",
  file: "frame.png",
  permissionConfirmed: true,
};
const legend = [
  { minDbz: 0, color: "#69af43" },
  { minDbz: 40, color: "#dc4321" },
];
const observedRadar = { ...observation, productId: "nexrad-base-reflectivity", radar: { station: "KPDT", noData: "transparent", legend } };
const forecast = { ...observation, productId: "cloud-model", kind: "forecast", issuedAt: "2026-03-07T02:00:00-08:00" };

const forecastRadar = {
  ...forecast,
  productId: "hrrr-composite-reflectivity",
  issuedAt: "2026-03-09T02:00:00Z",
  radar: { noData: "transparent", legend },
};

describe("raster frame configuration", () => {
  it("preserves explicit observation/forecast times and resolves paths relative to the manifest", () => {
    const [observed, predicted] = rasterFrames([observation, forecast], path);
    expect(observed).toMatchObject({
      validAt: "2026-03-09T05:00:00.000Z",
      issuedAt: null,
      bbox: [170, 10, -160, 60],
      source: { kind: "file", path: "/tmp/test/frame.png" },
    });
    expect(predicted).toMatchObject({ kind: "forecast", issuedAt: "2026-03-07T10:00:00.000Z" });
  });
  it("rejects unconfirmed permission, bad bounds, ambiguous timestamps and unauthorized transport", () => {
    for (const update of [
      { permissionConfirmed: false },
      { bbox: "world" },
      { bbox: [180, 0, -180, 2] },
      { bbox: [1, 6, 2, 5] },
      { validAt: "2026-02-30T12:00:00Z" },
      { validAt: "2026-03-09T05:00:00" },
      { file: undefined, url: "https://127.0.0.1/frame.png" },
      { url: "https://example.com/frame.png" },
      { kind: "forecast" },
      { issuedAt: forecast.issuedAt },
    ]) {
      expect(() => rasterFrames([{ ...observation, ...update }], path)).toThrow();
    }
  });
  it("never relabels a model grid as measured radar or invents missing metadata", () => {
    const [observed, modeled] = rasterFrames([observedRadar, forecastRadar], path);
    expect(observed?.radar).toEqual({ product: "nexrad-base-reflectivity", station: "KPDT", legend });
    expect(modeled?.radar).toEqual({ product: "hrrr-composite-reflectivity", station: null, legend });
    expect(() => rasterFrames([{ ...observation, productId: forecastRadar.productId, radar: forecastRadar.radar }], path)).toThrow("kind");
    expect(() => rasterFrames([{ ...forecastRadar, radar: undefined }], path)).toThrow("metadata");
    expect(() => rasterFrames([{ ...forecastRadar, validAt: "2026-03-09T04:01:00Z" }], path)).toThrow("whole-hour");
    expect(() => rasterFrames([{ ...forecastRadar, radar: { ...forecastRadar.radar, legend: [...legend].reverse() } }], path)).toThrow(
      "legend",
    );
  });
  it("rejects a forecast issued after its target time", () => {
    expect(() => rasterFrames([{ ...forecast, issuedAt: "2026-03-10T00:00:00Z" }], path)).toThrow("issue time");
  });
});

it.skipIf(!process.env.RASTER_TEST_DATABASE_URL)(
  "archives and reads real raster bytes in PostgreSQL, using local calendar days and bounds",
  async () => {
    const url = new URL(process.env.RASTER_TEST_DATABASE_URL!);
    const control = new Database(url.toString());
    const schema = "test_raster_" + randomUUID().replaceAll("-", "");
    await control.pool.query("CREATE SCHEMA " + schema);
    url.searchParams.set("options", "-c search_path=" + schema);
    const db = new Database(url.toString());
    try {
      await db.pool.query(await readFile("db/migrations/0001_initial.sql", "utf8"));
      const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7MsAAAAASUVORK5CYII=", "base64");
      const image = inspectImage(bytes);
      const [recorded, predicted, earlierRun] = rasterFrames(
        [observation, forecast, { ...forecast, issuedAt: "2026-03-06T05:00:00Z" }],
        path,
      );
      if (!recorded || !predicted || !earlierRun) throw new Error("Missing test frames");
      const at = new Date("2026-03-09T06:00:00Z");
      await expect(saveRaster(db, recorded, image, new Date("2026-03-08T06:00:00Z"))).rejects.toThrow("after retrieval");
      expect(await saveRaster(db, recorded, image, at)).toBe(true);
      expect(await saveRaster(db, predicted, image, at)).toBe(true);
      expect(await saveRaster(db, earlierRun, image, at)).toBe(true);
      expect(await saveRaster(db, recorded, image, new Date("2026-03-10T05:00:00Z"))).toBe(false);
      const q = { latitude: 33, longitude: -175, date: "2026-03-08", timezone: "America/Los_Angeles" };
      const rows = await rasterDay(db, q);
      expect(rows.map((r) => r.kind)).toEqual(["forecast", "forecast", "observation"]);
      expect(rows[2]).toMatchObject({ validAt: recorded.validAt, issuedAt: null, retrievedAt: at.toISOString(), width: 1, height: 1 });
      expect(await rasterDay(db, { ...q, longitude: 180 })).toHaveLength(3);
      expect(await rasterDay(db, { ...q, longitude: -180 })).toHaveLength(3);
      expect(await rasterDay(db, { ...q, longitude: 0 })).toEqual([]);
      expect(await rasterDay(db, { ...q, date: "2026-03-09" })).toEqual([]);
      expect(await readRaster(db, rows[0]!.id)).toEqual({ mime: "image/png", bytes });
      expect(await readRaster(db, randomUUID())).toBeNull();
      const totals = await db.pool.query(
        "SELECT (SELECT count(*) FROM webcam_images)::int blobs,(SELECT count(*) FROM domain_events)::int events",
      );
      expect(totals.rows[0]).toEqual({ blobs: 1, events: 3 });
      for (const radar of rasterFrames([forecastRadar, observedRadar], path)) expect(await saveRaster(db, radar, image, at)).toBe(true);
      const withRadar = await rasterDay(db, q);
      expect(withRadar.filter((r) => r.radar).map((r) => r.radar)).toMatchObject([
        { kind: "forecast", observedAt: null, runAt: "2026-03-09T02:00:00.000Z", leadMinutes: 180, units: "dBZ" },
        { kind: "observation", observedAt: "2026-03-09T05:00:00.000Z", runAt: null, leadMinutes: null, units: "dBZ", station: "KPDT" },
      ]);
    } finally {
      await db.close();
      await control.pool.query("DROP SCHEMA " + schema + " CASCADE");
      await control.close();
    }
  },
);
