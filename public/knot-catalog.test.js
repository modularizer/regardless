import { describe, it, expect } from "vitest";
import { categories, findKnots, knots } from "./knot-catalog.js";

describe("Weather or Knot field guide", () => {
  it("gives every knot an individually addressable, fully illustrated lesson", () => {
    expect(knots.length).toBeGreaterThanOrEqual(12);
    expect(new Set(knots.map(knot => knot.id)).size).toBe(knots.length);
    for (const knot of knots) {
      expect(knot.id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
      expect(categories[knot.group]).toBeTruthy();
      expect(knot.steps.length).toBeGreaterThanOrEqual(3);
      if (!knot.steps.some(step=>step.drawing.fabric)) expect(knot.steps.at(-1).title).toBe("Check your knot");
      for (const step of knot.steps) {
        expect(step.title.trim()).toBeTruthy();
        expect(step.text.trim()).toBeTruthy();
        if (step.drawing.fabric) {
          expect(["bow","necktie"]).toContain(step.drawing.fabric.kind);
          expect(Number.isInteger(step.drawing.fabric.i)).toBe(true);
        } else {
          expect(step.drawing.rope).toMatch(/^M\d/);
          expect(step.drawing.tip === null || step.drawing.tip.every(Number.isFinite)).toBe(true);
        }
      }
    }
  });
  it("finds aliases and uses, and combines search with the category", () => {
    expect(findKnots("reef").map(knot => knot.id)).toEqual(["square-knot"]);
    expect(findKnots("LARK'S HEAD").map(knot => knot.id)).toEqual(["larks-head"]);
    expect(findKnots("post", "hitch").map(knot => knot.id)).toEqual(["clove-hitch", "round-turn", "half-hitch"]);
    expect(findKnots("reef", "loop")).toEqual([]);
  });
});
