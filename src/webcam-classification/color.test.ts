import { describe, it, expect } from "vitest";
import { classifyColors, decodeColorImage } from "./color.js";
const regions = { sky: { x: 0, y: 0, width: 1, height: 0.5 }, ground: { x: 0, y: 0.5, width: 1, height: 0.5 } };
function raster(make: (x: number, y: number) => number[]) {
  return { width: 16, height: 16, rgb: Uint8Array.from(Array.from({ length: 256 }, (_, i) => make(i % 16, Math.floor(i / 16))).flat()) };
}
describe("camera color baseline", () => {
  it("separates blue sky, mixed clouds and pale overcast", () => {
    for (const [sky, make] of [
      ["clear", () => [55, 142, 210]],
      ["partly-cloudy", (x: number) => (x < 8 ? [55, 142, 210] : [204, 206, 210])],
      ["overcast", () => [174, 176, 177]],
    ] as const) {
      const out = classifyColors(
        raster((x, y) => (y < 8 ? make(x) : [98, 120, 46])),
        regions,
      );
      expect(out).toMatchObject({ sky, snowCover: "none-visible" });
    }
  });
  it("distinguishes patchy and textured continuous cover, and abstains at night or on saturated/uniform white", () => {
    const sky = [75, 152, 209];
    expect(
      classifyColors(
        raster((x, y) => (y < 8 ? sky : x < 8 ? [190, 202, 216] : [97, 125, 58])),
        regions,
      ).snowCover,
    ).toBe("patchy");
    expect(
      classifyColors(
        raster((x, y) => (y < 8 ? sky : x < 8 ? [181, 192, 205] : [217, 228, 242])),
        regions,
      ).snowCover,
    ).toBe("continuous");
    for (const white of [
      [255, 255, 255],
      [197, 199, 202],
    ])
      expect(
        classifyColors(
          raster((_x, y) => (y < 8 ? sky : white)),
          regions,
        ).snowCover,
      ).toBe("uncertain");
    expect(
      classifyColors(
        raster((_x, y) => (y < 8 ? [16, 24, 28] : [189, 204, 208])),
        regions,
      ),
    ).toMatchObject({ sky: "uncertain", snowCover: "uncertain" });
  });
  it("rejects malformed input before decoding", () => {
    expect(() => decodeColorImage(Buffer.from("not-an-image"))).toThrow("static JPEG or PNG");
    expect(() => classifyColors({ width: 3, height: 4, rgb: new Uint8Array(4) }, regions)).toThrow("bounded RGB");
  });
});
