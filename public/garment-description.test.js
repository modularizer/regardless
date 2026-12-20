import { expect, it } from "vitest";
import { describeGarment } from "./garment-description.js";
it("resolves a named two-color shirt design without guessing extra details", () => {
  expect(describeGarment("purple shirt with a yellow stripe")).toEqual({
    garment: "base",
    color: "#743f99",
    accentColor: "#f4cc53",
    pattern: "stripe",
  });
  expect(describeGarment("yellow stripes on a navy blue long-sleeved shirt")).toMatchObject({
    garment: "base",
    color: "#22355c",
    accentColor: "#f4cc53",
    pattern: "stripes",
    cut: "long-sleeve",
  });
  expect(describeGarment("red climbing harness")).toMatchObject({ color: "#b84c4c", notice: expect.stringContaining("No matching") });
  expect(describeGarment("black rain jacket")).toEqual({ garment: "shell", color: "#22262a" });
});
