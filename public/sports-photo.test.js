import { expect, it } from "vitest";
import { readPhotoMetadata } from "./sports-photo.js";

function fixture({ little = true, offset = "-08:00", date = "2026:02:07 12:20:00", bad = false } = {}) {
  const b = new Uint8Array(280),
    v = new DataView(b.buffer);
  const u16 = (n, x) => v.setUint16(n, x, little),
    u32 = (n, x) => v.setUint32(n, x, little);
  function entry(n, tag, type, count, value) {
    u16(n, tag);
    u16(n + 2, type);
    u32(n + 4, count);
    u32(n + 8, value);
  }
  const str = (n, s) => b.set(new TextEncoder().encode(s), n);
  u16(0, little ? 0x4949 : 0x4d4d);
  u16(2, 42);
  u32(4, 8);
  u16(8, 2);
  entry(10, 0x8769, 4, 1, 40);
  entry(22, 0x8825, 4, 1, 80);
  u16(40, offset ? 2 : 1);
  entry(42, 0x9003, 2, 20, 142);
  str(142, date);
  if (offset) {
    entry(54, 0x9011, 2, 7, 162);
    str(162, offset);
  }
  u16(80, 4);
  entry(82, 1, 2, 2, 0);
  str(90, "N");
  entry(94, 2, 5, 3, 180);
  entry(106, 3, 2, 2, 0);
  str(114, "W");
  entry(118, 4, 5, 3, bad ? 999 : 204);
  for (const [p, value] of [
    [180, 44],
    [188, 30],
    [196, 0],
    [204, 121],
    [212, 15],
    [220, 0],
  ]) {
    u32(p, value);
    u32(p + 4, 1);
  }
  return b;
}
function jpeg(bytes) {
  const result = new Uint8Array(bytes.length + 14);
  result.set([255, 216, 255, 225, 0, 0, 69, 120, 105, 102, 0, 0]);
  new DataView(result.buffer).setUint16(4, bytes.length + 8);
  result.set(bytes, 12);
  result.set([255, 217], 12 + bytes.length);
  return result;
}
it("reads JPEG EXIF in either byte order", () => {
  for (const little of [true, false]) {
    const raw = jpeg(fixture({ little }));
    expect(readPhotoMetadata(raw.buffer)).toEqual({
      latitude: 44.5,
      longitude: -121.25,
      localTime: "2026-02-07T12:20:00",
      utcOffset: "-08:00",
      capturedAt: "2026-02-07T20:20:00.000Z",
    });
  }
});
it("does not invent a zone or normalize impossible calendar dates", () => {
  expect(readPhotoMetadata(jpeg(fixture({ offset: null })))).not.toHaveProperty("capturedAt");
  expect(readPhotoMetadata(jpeg(fixture({ date: "2026:02:30 12:20:00" })))).not.toHaveProperty("localTime");
});
it("ignores bad GPS offsets and truncated data", () => {
  expect(readPhotoMetadata(jpeg(fixture({ bad: true })))).not.toHaveProperty("latitude");
  expect(readPhotoMetadata(jpeg(fixture()).subarray(0, 26))).toEqual({});
});
it("reads only a bounded PNG eXIf chunk", () => {
  const tiff = fixture();
  const png = new Uint8Array(tiff.length + 20);
  png.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(png.buffer);
  view.setUint32(8, tiff.length);
  view.setUint32(12, 0x65584966);
  png.set(tiff, 16);
  expect(readPhotoMetadata(png)).toMatchObject({ latitude: 44.5, longitude: -121.25 });
  view.setUint32(8, 0xffffffff);
  expect(readPhotoMetadata(png)).toEqual({});
});
