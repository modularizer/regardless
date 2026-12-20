import { describe, expect, it } from "vitest";
import { rasterCoverage, rasterDisplay, rasterManifest, validateRasterCapture, validateRasterQuery } from "./raster-domain.js";

const query = { latitude: 46, longitude: -180, date: "2026-11-01", timezone: "America/Los_Angeles" };
const manifest = {
  productId: "hrrr-composite-reflectivity", label: "Forecast", credit: "Fixture", bbox: [170, 44, -160, 49],
  kind: "forecast", validAt: "2026-11-01T08:00:00Z", issuedAt: "2026-10-31T23:00:00-07:00",
  file: "reflectivity.png", permissionConfirmed: true,
  radar: { noData: "transparent", legend: [{ minDbz: 0, color: "#225544" }, { minDbz: 25, color: "#ff33aa" }] },
};

describe("shared raster archive policy", () => {
  it("keeps issue, valid, and capture times distinct and never labels model output as a scan", () => {
    const metadata = rasterManifest([manifest])[0]!.metadata;
    const retrievedAt = "2026-11-01T07:00:00.000Z";
    expect(() => validateRasterCapture(metadata, { mime: "image/png" }, retrievedAt)).not.toThrow();
    expect(() => validateRasterCapture(metadata, { mime: "image/jpeg" }, retrievedAt)).toThrow("PNG");
    expect(() => validateRasterCapture(metadata, { mime: "image/png" }, "2026-11-01T05:00:00.000Z")).toThrow("after retrieval");
    expect(rasterDisplay(metadata, { retrievedAt, id: "fixture", width: 1, height: 1 })).toMatchObject({
      kind: "forecast", validAt: "2026-11-01T08:00:00.000Z", issuedAt: "2026-11-01T06:00:00.000Z",
      retrievedAt, radar: { observedAt: null, runAt: "2026-11-01T06:00:00.000Z", leadMinutes: 120 },
    });
  });

  it("accepts both signs at the date line but not a location outside the covered area", () => {
    expect(() => validateRasterQuery(query)).not.toThrow();
    const { bbox } = rasterManifest([manifest])[0]!.metadata;
    expect(rasterCoverage(bbox, query)).toBe(true);
    expect(rasterCoverage(bbox, { ...query, longitude: 180 })).toBe(true);
    expect(rasterCoverage([170, 44, 180, 49], query)).toBe(true);
    expect(rasterCoverage(bbox, { ...query, longitude: 0 })).toBe(false);
    expect(rasterCoverage(bbox, { ...query, latitude: 0 })).toBe(false);
    expect(() => validateRasterQuery({ ...query, timezone: "invalid" })).toThrow();
    expect(() => validateRasterQuery({ ...query, date: "2026-11-31" })).toThrow();
  });
});
