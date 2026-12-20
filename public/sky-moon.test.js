import { describe, expect, it } from "vitest";
import { moonPath, moonTrend, moonPhaseDescription } from "./sky.js";

describe("Moon phase glyph", () => {
  it("uses a continuously changing terminator even within the same phase name", () => {
    const sample = (illuminationFraction) => moonPath({ phase: "first-quarter", phaseAngleDegrees: 88, illuminationFraction });
    expect(sample(0.46)).toContain("A0.800000 10 0 0 0");
    expect(sample(0.54)).toContain("A0.800000 10 0 0 1");
    expect(sample(0.5)).toContain("L12 2");
    expect(sample(0.999)).toContain("A9.980000");
    expect(sample(0)).toBe("");
    expect(sample(1)).toContain("A10 10 0 0 1 12 2");
  });

  it("uses the continuous phase angle for the arrow and the lit side", () => {
    const before = { phase: "full-moon", phaseAngleDegrees: 179, illuminationFraction: 0.998 };
    const after = { ...before, phaseAngleDegrees: 181 };
    expect(moonTrend(before)).toBe("waxing");
    expect(moonTrend(after)).toBe("waning");
    expect(moonTrend({ ...before, phaseAngleDegrees: 180 })).toBeNull();
    expect(moonPath(before)).toContain("A10 10 0 0 1 12 22");
    expect(moonPath(after)).toContain("A10 10 0 0 0 12 22");
    expect(moonPhaseDescription(after)).toMatch(/99.8% illuminated at noon, waning/);
  });
});
