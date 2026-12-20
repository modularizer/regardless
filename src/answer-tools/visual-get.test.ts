import { expect, it } from "vitest";
import { parseVisualGet, VisualGetError } from "./visual-get.js";
const query = (params: Record<string, string>) => "/agentVisual?" + new URLSearchParams(params);
it("parses ordinary weather and richly typed render targets", () => {
  expect(parseVisualGet(query({ condition: "rain", isDay: "false", title: "Midday & later", theme: "sky", accent: "#aacdef" }))).toEqual({
    visual: { format: "svg", condition: "rain", isDay: false, title: "Midday & later", theme: { preset: "sky", accent: "#aacdef" } },
  });
  const points = [
    { label: "AM", value: -2 },
    { label: "PM", value: 0 },
  ];
  expect(
    parseVisualGet(query({ format: "png", width: "640", component: "series", props: JSON.stringify({ heading: "Trend", points }) })),
  ).toEqual({ visual: { format: "png", width: 640, component: { type: "series", heading: "Trend", points } } });
  const boardId = "Abcdefghijklmnopqrs123";
  expect(parseVisualGet(query({ boardId, block: "0" }))).toEqual({ boardId, visual: { format: "svg", fromBoard: { blockIndex: 0 } } });
  expect(parseVisualGet(query({ view: JSON.stringify({ title: "Views", blocks: [] }) }))).toEqual({
    visual: { format: "svg", view: { title: "Views", blocks: [] } },
  });
});
it("rejects ambiguous, malformed, oversized or reserved input", () => {
  for (const url of [
    "/agentVisual?condition=rain&%63ondition=snow",
    "/agentVisual?condition=rain&title=%C0%AF",
    "/agentVisual?condition=rain&title=%x1",
    "/agentVisual?condition=rain&token=never",
    query({ component: "series", props: '{"points":[{"__proto__":{}}]}' }),
    query({ component: "text", props: '{"type":"text"}' }),
    query({ view: "{}", condition: "wind" }),
    query({ width: "3e2", condition: "wind" }),
    query({ isDay: "1", condition: "wind" }),
    query({ component: "text", props: "[]" }),
    query({ title: "x".repeat(13_000), condition: "wind" }),
  ])
    expect(() => parseVisualGet(url)).toThrow(VisualGetError);
});
