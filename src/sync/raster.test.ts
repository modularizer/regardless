import { describe, expect, it } from "vitest";
import { rasterManifest } from "../environment/raster-domain.js";
import { webcamDigest } from "./webcam.js";
import { decodeRasterCopy, rasterCopy, sameRasterReceipt, type RasterReceipt } from "./raster.js";

const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7MsAAAAASUVORK5CYII="), x => x.charCodeAt(0));
const now = Date.parse("2026-12-17T20:30:00Z");
async function sample() {
  const parsed = rasterManifest([{
    productId: "nexrad-base-reflectivity", label: "Radar", credit: "Fixture", kind: "observation",
    validAt: "2026-12-17T19:00:00Z", bbox: [170, 23, -160, 50], permissionConfirmed: true,
    radar: { station: "KPDT", noData: "transparent", legend: [{ minDbz: 0, color: "#001122" }, { minDbz: 35, color: "#ff0033" }] },
  }])[0]!.metadata;
  const frame: RasterReceipt = { ...parsed, id: "2f08fec1-516e-41d5-991b-647bc2824dfe", sourceKind: "https",
    retrievedAt: "2026-12-17T20:00:00.000Z", sha256: await webcamDigest(bytes), width: 1, height: 1 };
  return rasterCopy(frame, bytes, "image/png");
}
describe("immutable raster sync receipt", () => {
  it("round-trips exact bytes and metadata through the common codec", async () => {
    const wire = await sample();
    const result = await decodeRasterCopy(JSON.parse(JSON.stringify(wire)), now);
    expect(result.bytes).toEqual(bytes);
    expect(sameRasterReceipt(result.frame, wire.frame)).toBe(true);
    expect(sameRasterReceipt(result.frame, { ...wire.frame, credit: "Changed" })).toBe(false);
    expect(sameRasterReceipt(result.frame, { ...wire.frame, retrievedAt: "2026-12-17T20:01:00.000Z" })).toBe(false);
  });
  it("refuses damaged payloads, changed dimensions, invalid radar metadata and extra fields", async () => {
    const wire = await sample();
    await expect(decodeRasterCopy({ ...wire, frame: { ...wire.frame, width: 2 } }, now)).rejects.toThrow("checksum or dimensions");
    await expect(decodeRasterCopy({ ...wire, frame: { ...wire.frame, sha256: "f".repeat(64) } }, now)).rejects.toThrow("checksum or dimensions");
    await expect(decodeRasterCopy({ ...wire, frame: { ...wire.frame, sourceUrl: "https://invalid.example/private" } }, now)).rejects.toThrow("fields");
    await expect(decodeRasterCopy({ ...wire, frame: { ...wire.frame, radar: { ...wire.frame.radar, product: "hrrr-composite-reflectivity" } } }, now))
      .rejects.toThrow("product");
    await expect(decodeRasterCopy({ ...wire, frame: { ...wire.frame, retrievedAt: "2026-12-17T18:00:00.000Z" } }, now)).rejects.toThrow("after retrieval");
  });
});
