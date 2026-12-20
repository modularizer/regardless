import { expect, it } from "vitest";
import { componentCatalog, componentExample } from "./component-library.js";
import { parseBoardBlock } from "./agent-board.js";
import { parseVisualGet } from "./visual-get.js";
import { renderVisualSelection } from "./server-components.js";

it("publishes unique, valid recipes that really render through the documented URL contract", async () => {
  const { components } = componentCatalog;
  expect(new Set(components.map((entry) => entry.id)).size).toBe(components.length);
  expect(components.slice(0, 2).map((entry) => entry.id)).toEqual(["forecast-comparison", "condition-timeline"]);
  for (const item of components) {
    expect(parseBoardBlock(componentExample(item.id)).type).toBe(item.id);
    const { type, ...props } = item.example;
    const query = new URLSearchParams({ component: type, props: JSON.stringify(props), width: "480", theme: "rain" });
    const output = await renderVisualSelection(parseVisualGet("/agentVisual?" + query).visual);
    expect(output.mime).toBe("image/svg+xml");
    expect(output.bytes.toString()).toContain('width="480"');
  }
  expect(componentExample("not-a-component")).toBeUndefined();
});
