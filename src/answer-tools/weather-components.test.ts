import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { paletteFor } from "./appearance.js";
import { parseWeatherComponent, renderWeatherComponent } from "./weather-components.js";
const forecasts = {
  type: "forecast-comparison",
  heading: "Snow & melt",
  target: "Thursday at 9 AM",
  unit: "mm",
  forecasts: [
    { label: "10 days ago", value: null },
    { label: "Yesterday", value: 0 },
  ],
  observed: null,
};
const timeline = {
  type: "condition-timeline",
  heading: "Evening",
  unit: "°C",
  periods: [
    { label: "5 PM", condition: "rain", temperature: 0, precipitationProbability: 0 },
    { label: "8 PM", condition: "neutral" },
  ],
};
it("separates missing values from numeric zero and preserves input order", () => {
  const c = parseWeatherComponent(forecasts),
    t = parseWeatherComponent(timeline);
  expect(c).toEqual(forecasts);
  expect(t).toEqual(timeline);
  const cmp = renderWeatherComponent(c, 320, paletteFor("forest"), 0).markup;
  expect(cmp).toContain("No observation supplied");
  expect(cmp).toContain("Snow &amp; melt");
  expect(cmp).toContain("0 mm");
  expect(cmp.indexOf("10 days ago")).toBeLessThan(cmp.indexOf("Yesterday"));
  const time = renderWeatherComponent(t, 320, paletteFor("forest"), 0).markup;
  expect(time).toContain("0% precip");
  expect(time).toContain("Not reported");
});
it("rejects unexpected, malformed and duplicate data", () => {
  expect(() => parseWeatherComponent({ ...forecasts, html: "<svg>" })).toThrow();
  expect(() => parseWeatherComponent({ ...forecasts, observed: Infinity })).toThrow();
  expect(() =>
    parseWeatherComponent({
      ...forecasts,
      forecasts: [
        { label: "AM", value: 1 },
        { label: "am", value: 2 },
      ],
    }),
  ).toThrow();
  expect(() =>
    parseWeatherComponent({ ...timeline, periods: [{ label: "5 PM", condition: "rain", precipitationProbability: 101 }] }),
  ).toThrow();
});
it.skipIf(spawnSync("/usr/bin/ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0)("rasterizes both actual SVG layouts", () => {
  const dir = mkdtempSync(join(tmpdir(), "weather-component-"));
  try {
    for (const recipe of [forecasts, timeline]) {
      const width = 376,
        card = renderWeatherComponent(parseWeatherComponent(recipe), width, paletteFor("forest"), 0);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${card.height}">${card.markup}</svg>`;
      const path = join(dir, "demo.svg");
      writeFileSync(path, svg);
      const png = spawnSync("/usr/bin/ffmpeg", [
        "-v",
        "error",
        "-i",
        path,
        "-frames:v",
        "1",
        "-c:v",
        "png",
        "-threads",
        "1",
        "-f",
        "image2pipe",
        "pipe:1",
      ]);
      expect(png.stderr.toString()).toBe("");
      expect(png.stdout.readUInt32BE(16)).toBe(width);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
