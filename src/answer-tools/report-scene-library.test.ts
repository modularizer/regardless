import { expect, it } from "vitest";
import { reportSceneLibrary, renderReportScene } from "./report-scene-library.js";

it("provides eight painted weather editions for sixteen independently composed landscapes", () => {
  expect(reportSceneLibrary).toHaveLength(128);
  expect(new Set(reportSceneLibrary.map((scene) => scene.id)).size).toBe(128);
  expect(new Set(reportSceneLibrary.map((scene) => scene.category)).size).toBe(7);
  const images = reportSceneLibrary.map((scene) => renderReportScene(scene.id));
  expect(new Set(images).size).toBe(128);
  expect(images.every((image) => image && image.startsWith("<svg ") && image.length < 30_000)).toBe(true);
  expect(renderReportScene("pine-ridge-clear")).toEqual(renderReportScene("pine-ridge-clear"));
});
it("addresses only local, known art with no interpolation of caller-provided data", () => {
  for (const unknown of ["../pine-ridge-clear", "toString", "x<script>alert(1)</script>", {}, null]) {
    expect(renderReportScene(unknown)).toBeUndefined();
  }
  for (const { id } of reportSceneLibrary) {
    expect(renderReportScene(id)).not.toMatch(/<script|<foreignObject|\son\w+\s*=|\shref=/i);
  }
});
