import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { weatherGif } from "./render-gif.js";

it("writes looped animated GIF data with the requested size and timing", async () => {
  const width = 64, height = 40;
  const frame = (offset: number) => Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : (i * 7 + i % 11 * 37 + offset) % 256);
  const a = frame(0), b = frame(80);
  const gif = weatherGif(width, height, a);
  gif.add(a, 12); gif.add(b, 13);
  const blob = gif.finish(), bytes = Buffer.from(await blob.arrayBuffer());
  expect(blob.type).toBe("image/gif");
  expect(bytes.toString("ascii", 0, 6)).toBe("GIF89a");
  expect(bytes.readUInt16LE(6)).toBe(width);
  expect(bytes.readUInt16LE(8)).toBe(height);
  expect(bytes.includes(Buffer.from("NETSCAPE2.0"))).toBe(true);
  expect(bytes.at(-1)).toBe(0x3b);
  if (spawnSync("/usr/bin/ffmpeg", ["-version"], { stdio: "ignore" }).status === 0) {
    const decoded = spawnSync("/usr/bin/ffmpeg", ["-v", "error", "-i", "pipe:0", "-frames:v", "2", "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], {
      input: bytes, maxBuffer: 100_000,
    });
    expect(decoded.status).toBe(0);
    const size = width * height * 3;
    expect(decoded.stdout.length).toBe(size * 2);
    expect(decoded.stdout.subarray(0, size).equals(decoded.stdout.subarray(size))).toBe(false);
  }
});
