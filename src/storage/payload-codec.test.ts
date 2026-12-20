import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodePayload, encodePayload } from "./payload-codec.js";

const forecast = JSON.stringify({
  hourly: {
    time: Array.from({ length: 240 }, (_, i) => new Date(Date.UTC(2025, 0, 1, i)).toISOString()),
    temperature_2m: Array.from({ length: 240 }, (_, i) => Math.round((12 + 6 * Math.sin((i * Math.PI) / 12)) * 10) / 10),
    wind_speed_10m: Array.from({ length: 240 }, (_, i) => Math.round(8 + 3 * Math.sin((i * Math.PI) / 12))),
    precipitation: Array.from({ length: 240 }, (_, i) => (i % 42 === 0 ? 0.1 : 0)),
  },
  location: "Bend — Oregon ☃️",
});

describe("archive payload codec", () => {
  it("deterministically round-trips exact UTF-8 including BOM, whitespace, and Unicode", async () => {
    const source = "\uFEFF\n" + forecast + "\n";
    const encoded = await encodePayload(source);
    expect(encoded.text).toBeNull();
    expect(encoded.gzip?.length).toBeLessThan(Buffer.byteLength(source));
    expect(await encodePayload(source)).toEqual(encoded);
    expect(await decodePayload(encoded.text, encoded.gzip)).toBe(source);
  });

  it("keeps short and non-beneficial payloads as original text", async () => {
    for (const data of ["{}", "This text is not compressible."]) {
      const encoded = await encodePayload(data);
      expect(encoded).toEqual({ text: data, gzip: null });
      expect(await decodePayload(encoded.text, encoded.gzip)).toBe(data);
    }
    expect(await decodePayload("old text row", null)).toBe("old text row");
  });

  it("rejects missing, ambiguous, corrupt and non-UTF-8 representations", async () => {
    const gzip = gzipSync(forecast);
    const corrupt = Buffer.from(gzip);
    corrupt[corrupt.length - 8] = (corrupt[corrupt.length - 8] ?? 0) ^ 1;
    await expect(decodePayload(null, null)).rejects.toThrow("exactly one");
    await expect(decodePayload("text", gzip)).rejects.toThrow("exactly one");
    await expect(decodePayload(null, corrupt)).rejects.toThrow("corrupt");
    await expect(decodePayload(null, gzipSync(Buffer.from([0xc0, 0xff])))).rejects.toThrow("corrupt");
  });

  it("enforces byte limits when reading and writing compressed payloads", async () => {
    const oversized = "é".repeat(2_000_001);
    await expect(encodePayload(oversized)).rejects.toThrow("exceeds 4 MB");
    await expect(decodePayload(null, gzipSync(oversized))).rejects.toThrow("exceeds 4 MB");
    await expect(decodePayload(null, Buffer.alloc(4_000_001))).rejects.toThrow("invalid size");
  });
});
