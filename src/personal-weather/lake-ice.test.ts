import { describe, expect, it } from "vitest";
import { parseLakeIceDetails } from "./lake-ice.js";

describe("personal lake ice details", () => {
  it("distinguishes explicit zero readings from omitted details", () => {
    expect(parseLakeIceDetails(undefined)).toEqual({});
    expect(parseLakeIceDetails({ spots: [] })).toEqual({});
    expect(parseLakeIceDetails({ coveragePct: 0, minThicknessCm: 0, maxThicknessCm: 0, averageThicknessCm: -0 })).toEqual({
      coveragePct: 0,
      minThicknessCm: 0,
      maxThicknessCm: 0,
      averageThicknessCm: 0,
    });
  });

  it("accepts name, coordinates, or both without inferring lake-wide measurements", () => {
    expect(
      parseLakeIceDetails({
        spots: [
          { label: "  Boat ramp  ", thicknessCm: 0 },
          { latitude: 0, longitude: 0, thicknessCm: 20.2 },
          { label: "North shore", latitude: 44.1, longitude: -121.3, thicknessCm: 10 },
        ],
      }),
    ).toEqual({
      spots: [
        { label: "Boat ramp", thicknessCm: 0 },
        { latitude: 0, longitude: 0, thicknessCm: 20.2 },
        { label: "North shore", latitude: 44.1, longitude: -121.3, thicknessCm: 10 },
      ],
    });
    expect(
      parseLakeIceDetails({
        minThicknessCm: 1,
        maxThicknessCm: 20,
        averageThicknessCm: 3,
        spots: [{ label: "Boat ramp", thicknessCm: 10 }],
      }),
    ).toMatchObject({ averageThicknessCm: 3 });
  });

  it("rejects inconsistent summaries, unknown fields, nonnumbers, and out-of-range values", () => {
    expect(() => parseLakeIceDetails({ minThicknessCm: 8, maxThicknessCm: 0 })).toThrow("thinnest");
    expect(() => parseLakeIceDetails({ maxThicknessCm: 0, averageThicknessCm: 1 })).toThrow("Average");
    expect(() => parseLakeIceDetails({ minThicknessCm: 5, averageThicknessCm: 4 })).toThrow("Average");
    for (const coveragePct of [-1, "50", NaN, 101, Infinity, undefined]) {
      expect(() => parseLakeIceDetails({ coveragePct })).toThrow("coverage");
    }
    expect(() => parseLakeIceDetails({ minThicknessCm: -0.1 })).toThrow("cm");
    expect(() => parseLakeIceDetails({ safe: true })).toThrow("unknown");
    expect(() => parseLakeIceDetails(null)).toThrow("malformed");
  });

  it("rejects incomplete locations and bounds spot count and fields", () => {
    const invalid = [
      { thicknessCm: 4 },
      { thicknessCm: 4, label: " " },
      { thicknessCm: 4, latitude: 0 },
      { thicknessCm: 4, latitude: 91, longitude: 15 },
      { thicknessCm: 4, longitude: 400, latitude: 0 },
      { thicknessCm: 4, label: "Ramp", position: "wrong field" },
      { label: "x".repeat(101), thicknessCm: 4 },
      { label: "Ramp", thicknessCm: -1 },
      { label: "Ramp" },
    ];
    for (const spot of invalid) expect(() => parseLakeIceDetails({ spots: [spot] })).toThrow("spot 1");
    expect(() => parseLakeIceDetails({ spots: Array(21).fill({ label: "Ramp", thicknessCm: 4 }) })).toThrow("20");
  });
});
