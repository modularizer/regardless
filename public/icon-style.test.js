/** Keep compass direction, AQI bands, and persisted style input bounded. */
import { describe, expect, it } from "vitest";
import { mixedPrecipitationMarks, precipitationBandPositions, precipitationMarkCount } from "./weather-icon.js";
import { aqiBand, iconStyle, windBearing, windFrom, windSummary } from "./icon-style.js";

describe("wind and style", () => {
  it("formats the meteorological 'from' bearing and distinguishes gusts", () => {
    expect(windFrom(315)).toBe("NW");
    expect(windFrom(360)).toBe("N");
    expect(windBearing(undefined)).toBeNull();
    expect(windSummary({ windKmh: 27, gustKmh: 46, windFromDegrees: 315 })).toBe("27 km/h wind from NW · Gusts 46 km/h");
    expect(windSummary({ windKmh: 0 })).toBe("Calm");
  });
  it("restricts export style to bounded numbers, presets and hex overrides", () => {
    expect(iconStyle({ palette: "__proto__", stroke: 20, size: 99999, accent: "url(https://example.test)" })).toMatchObject({
      palette: "natural",
      stroke: 2,
      size: 1024,
      accent: null,
    });
  });
  it("keeps EPA AQI band thresholds distinct", () => {
    expect([undefined, 50, 51, 100, 101, 151, 201, 301].map((x) => aqiBand(x)?.label)).toEqual([
      undefined,
      "Good",
      "Moderate",
      "Moderate",
      "Unhealthy for sensitive groups",
      "Unhealthy",
      "Very unhealthy",
      "Hazardous",
    ]);
  });
});

it("clusters sparse rain and weaves mixed marks into a single horizontal band", () => {
  const two = precipitationBandPositions(2);
  expect(two[1].x - two[0].x).toBeLessThan(6);
  const mixed = precipitationBandPositions(2, 5);
  expect(mixed.map(({ kind }) => kind)).toEqual(["snow", "rain", "snow", "snow", "snow", "rain", "snow"]);
  expect(new Set(mixed.map(({ x }) => x)).size).toBe(7);
});

it("gives mixed weather a bounded, evenly spaced lane of distinct marks", () => {
  const light = mixedPrecipitationMarks(.1, .1);
  expect(light.map(({ kind }) => kind)).toEqual(["rain", "snow"]);
  expect(light[1].x - light[0].x).toBe(9);
  expect(mixedPrecipitationMarks(0, 3).every(({ kind }) => kind === "snow")).toBe(true);
  expect(mixedPrecipitationMarks(20, 9).map(({ kind }) => kind)).toEqual(["snow", "rain", "snow", "rain", "snow", "snow", "rain", "snow"]);
});

it("reads the same snowfall scale for both mixed precipitation and snow-only icons", () => {
  const snowInches = [0, .2, 2.5, 4, 9, 18, 24];
  const expected = [0, 1, 4, 5, 7, 9, 9];
  expect(snowInches.map(inches => precipitationMarkCount("snow", inches * 2.54))).toEqual(expected);
  const mixed = snowInches.map(inches => mixedPrecipitationMarks(.51, inches * 2.54));
  expect(mixed.map(marks => marks.filter(mark => mark.kind === "snow").length)).toEqual(expected);
  expect(mixed.map(marks => marks.filter(mark => mark.kind === "rain").length)).toEqual(snowInches.map(() => 1));
});
