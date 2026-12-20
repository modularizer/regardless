import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parseBoardDisplay } from "./agent-board.js";
import { paletteFor } from "./appearance.js";
import { componentCard } from "./component-svg.js";

const board = parseBoardDisplay({
  title: "Forecast archive",
  blocks: [
    { type: "text", heading: "A note in the archive", text: "Raw <script> & details" },
    {
      type: "metrics",
      heading: "Conditions at the trailhead",
      items: [
        { label: "Temperature", value: -1.25, unit: "°C" },
        { label: "Fresh snow", value: 0, unit: "cm" },
      ],
    },
    {
      type: "list",
      heading: "At the coast",
      items: [
        { title: "Tide gauge", detail: "No new data" },
        { title: "Webcam", detail: "Image recorded" },
      ],
    },
    {
      type: "series",
      heading: "Temperature",
      unit: "°C",
      points: [
        { label: "10 days out", value: -5 },
        { label: "5 days out", value: 2 },
        { label: "Actual", value: 0 },
      ],
    },
    {
      type: "report",
      heading: "Trail check",
      spec: { title: "Where you ran", fields: [{ id: "surface", kind: "choice", label: "Surface", options: ["Snow", "Mud"] }] },
    },
  ],
});
const theme = paletteFor("forest");
describe("component render fragments", () => {
  it("lays out all component types at phone and wide widths, with escaped text and no external content", () => {
    for (const w of [320, 850])
      for (const block of board.blocks) {
        if (block.type === "condition-timeline" || block.type === "forecast-comparison") throw new Error("Unexpected fixture block");
        const out = componentCard(block, w, theme);
        expect(out.height).toBeGreaterThan(100);
        expect(out.height).toBeLessThan(850);
        expect(out.markup).not.toMatch(/<(?:script|foreignObject|image)\b|(?:href|url)[=(]|NaN|Infinity/);
        if (block.type === "text") expect(out.markup).toContain("&lt;script&gt; &amp; details");
        if (block.type === "metrics") expect(out.markup).toContain(">0<");
        if (block.type === "report") expect(out.markup).toContain("Snow · Mud");
      }
  });
  it("plots single, flat and mixed-sign data without invalid geometry", () => {
    for (const values of [[0], [0, 0, 0], [-5, 5], [-1e12, 1e12], [1e-12, 2e-12]]) {
      const out = componentCard(
        { type: "series", heading: "Reading", unit: "mm", points: values.map((value, i) => ({ label: "Day " + i, value })) },
        320,
        theme,
      );
      expect(out.markup).not.toMatch(/NaN|Infinity/);
      expect(out.markup).toContain("<circle ");
      expect(out.markup).toContain("mm");
    }
  });
  const installed = spawnSync("/usr/bin/ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
  it.skipIf(!installed)("produces a pixel image using the native SVG decoder", () => {
    const temp = mkdtempSync(join(tmpdir(), "component-svg-"));
    try {
      for (const block of board.blocks) {
        if (block.type === "condition-timeline" || block.type === "forecast-comparison") throw new Error("Unexpected fixture block");
        const { height, markup } = componentCard(block, 328, theme);
        const raw = `<svg xmlns="http://www.w3.org/2000/svg" width="328" height="${height}">${markup}</svg>`;
        const svg = join(temp, "sample.svg");
        writeFileSync(svg, raw);
        const result = spawnSync(
          "/usr/bin/ffmpeg",
          ["-v", "error", "-i", svg, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-threads", "1", "pipe:"],
          { timeout: 3000 },
        );
        expect(result.stderr.toString()).toBe("");
        expect(result.status).toBe(0);
        expect(result.stdout.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      }
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
