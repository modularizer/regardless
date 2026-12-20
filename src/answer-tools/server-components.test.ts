import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { renderVisualSelection } from "./server-components.js";
import { parseVisualGet } from "./visual-get.js";
import { boardDisplayForRender, closeBoard, createBoard, publishBoard } from "./agent-board.js";

const series = {
  type: "series",
  heading: "Morning temperature",
  unit: "°C",
  points: [
    { label: "6 AM", value: -2 },
    { label: "8 AM", value: 0 },
    { label: "10 AM", value: 5 },
  ],
};
const metrics = { type: "metrics", heading: "Trail snapshot", items: [{ label: "Morning low", value: -2, unit: "°C" }] };
const view = {
  title: "West trail",
  summary: "Illustrative sample",
  blocks: [series, metrics, { type: "weather", heading: "Snow showers", condition: "snow", isDay: true }],
};
it("renders just the selected component, with the same SVG from GET and POST", async () => {
  const params = new URLSearchParams({
    component: "series",
    width: "420",
    theme: "glacier",
    props: JSON.stringify({ heading: series.heading, unit: series.unit, points: series.points }),
  });
  const image = await renderVisualSelection(parseVisualGet("/agentVisual?" + params).visual);
  const equivalent = await renderVisualSelection({ format: "svg", component: series, width: 420, theme: "glacier" });
  const svg = image.bytes.toString();
  expect(image.bytes).toEqual(equivalent.bytes);
  expect(svg).toContain('width="420"');
  expect(svg).toContain('data-theme="glacier"');
  expect(svg).toContain("Morning temperature");
  expect(svg).not.toContain("FIELD DESK");
  await expect(renderVisualSelection({ format: "svg", component: { ...series, heading: "<script>test</script>" } })).resolves.toMatchObject(
    { mime: "image/svg+xml" },
  );
  const escaped = (
    await renderVisualSelection({ format: "svg", component: { ...series, heading: "<script>test</script>" } })
  ).bytes.toString();
  expect(escaped).not.toContain("<script>");
  await expect(renderVisualSelection({ format: "svg", component: { ...series, url: "https://example.invalid" } })).rejects.toThrow(
    "Unknown",
  );
});
it("composes a full view and scopes rendering existing board content to its own agent key", async () => {
  const b = createBoard(),
    other = createBoard();
  try {
    publishBoard(b.id, b.agentToken, view);
    const got = await renderVisualSelection({ format: "svg", fromBoard: { blockIndex: 1 } }, undefined, () =>
      boardDisplayForRender(b.id, b.agentToken),
    );
    expect(got.bytes.toString()).toContain("Trail snapshot");
    expect(got.bytes.toString()).not.toContain("Morning temperature");
    await expect(
      renderVisualSelection({ format: "svg", fromBoard: {} }, undefined, () => boardDisplayForRender(b.id, other.agentToken)),
    ).rejects.toMatchObject({ status: 404 });
    const full = (await renderVisualSelection({ format: "svg", view })).bytes.toString();
    for (const text of ["West trail", "Morning temperature", "Trail snapshot", "Snow showers"]) expect(full).toContain(text);
    await expect(renderVisualSelection({ format: "svg", view, component: metrics })).rejects.toThrow("one component");
    await expect(
      renderVisualSelection({ format: "svg", fromBoard: { blockIndex: 5 } }, undefined, () => boardDisplayForRender(b.id, b.agentToken)),
    ).rejects.toMatchObject({ status: 404 });
  } finally {
    closeBoard(b.id, b.viewerToken);
    closeBoard(other.id, other.viewerToken);
  }
});
it.skipIf(spawnSync("/usr/bin/ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0)(
  "produces native component PNG, animated GIF and MP4 at the requested width",
  async () => {
    const png = await renderVisualSelection({ format: "png", width: 375, component: series });
    const gif = await renderVisualSelection({ format: "gif", width: 480, component: view.blocks[2] });
    const mp4 = await renderVisualSelection({ format: "mp4", width: 480, view });
    expect(png.bytes.readUInt32BE(16)).toBe(375);
    expect(gif.bytes.readUInt16LE(6)).toBe(480);
    expect(mp4.bytes.subarray(4, 8).toString()).toBe("ftyp");
    expect([png.mime, gif.mime, mp4.mime]).toEqual(["image/png", "image/gif", "video/mp4"]);
  },
  12000,
);
