import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { renderServerVisual } from "./server-visual.js";
it("renders a fixed SVG with literal text and rejects unknown fields", async () => {
  const { bytes, mime } = await renderServerVisual({ format: "svg", condition: "rain", title: "Hello <script>alert()</script>" });
  expect(mime).toBe("image/svg+xml");
  expect(bytes.toString()).toContain("&lt;script&gt;");
  expect(bytes.toString()).not.toContain("<script>");
  expect(bytes.toString()).toContain("WEATHER ILLUSTRATION");
  await expect(renderServerVisual({ format: "svg", condition: "rain", src: "https://untrusted.example" })).rejects.toThrow("Unknown");
});
it("applies an explicit theme ahead of a default without mutating subsequent renders", async () => {
  const visual = { format: "svg", condition: "rain" };
  const personal = { preset: "glacier", accent: "#84a7c0" };
  const first = (await renderServerVisual(visual, personal)).bytes.toString();
  expect(first).toContain('data-theme="glacier"');
  expect(first).toContain("#84a7c0");
  const override = (await renderServerVisual({ ...visual, theme: { preset: "ember", accent: "#1A2345" } }, personal)).bytes.toString();
  expect(override).toContain('data-theme="ember"');
  expect(override).toContain("#1a2345");
  expect((await renderServerVisual(visual, personal)).bytes.toString()).toBe(first);
  await expect(
    renderServerVisual({ ...visual, theme: { preset: "ember", accent: "url(https://example.invalid/p)" } }, personal),
  ).rejects.toThrow("hex");
});
const encoderAvailable = spawnSync("/usr/bin/ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
it.skipIf(!encoderAvailable)(
  "encodes PNG and moving GIF / MP4 using local encoders",
  async () => {
    const html = { condition: "snow", isDay: false };
    const png = await renderServerVisual({ ...html, format: "png", theme: "dune" });
    const gif = await renderServerVisual({ ...html, format: "gif", theme: "aurora" });
    const mp4 = await renderServerVisual({ ...html, format: "mp4", theme: { preset: "lagoon", accent: "#37aac3" } });
    const baseline = await renderServerVisual({ ...html, format: "png", theme: "forest" });
    expect(png.bytes.equals(baseline.bytes)).toBe(false);
    expect(png.bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(gif.bytes.toString("ascii", 0, 6)).toBe("GIF89a");
    expect(mp4.bytes.toString("ascii", 4, 8)).toBe("ftyp");
    expect([png.mime, gif.mime, mp4.mime]).toEqual(["image/png", "image/gif", "video/mp4"]);
    for (const media of [gif, mp4]) {
      const decode = spawnSync(
        "/usr/bin/ffmpeg",
        ["-v", "error", "-i", "pipe:0", "-frames:v", "3", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"],
        { input: media.bytes, maxBuffer: 3 * 640 * 360 * 3 + 65536 },
      );
      expect(decode.status).toBe(0);
      const size = 640 * 360 * 3;
      expect(decode.stdout.length).toBe(3 * size);
      expect(decode.stdout.subarray(0, size).equals(decode.stdout.subarray(size, 2 * size))).toBe(false);
    }
  },
  12_000,
);
