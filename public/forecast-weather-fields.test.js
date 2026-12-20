import { describe, expect, it } from "vitest";
import { atlasContour, fieldRuns, temperatureBands, temperatureInk } from "./forecast-weather-fields.js";

it("starts a new stroke at archive gaps and keeps zero-valued samples", () => {
  const slots = [{ day: { high: 3 } }, null, { day: { high: 0 } }, { day: { high: 2 } }, { day: {} }, { day: { high: 8 } }];
  expect(fieldRuns(slots, (day) => day?.high)).toEqual([
    [{ column: 0, amount: 3 }],
    [
      { column: 2, amount: 0 },
      { column: 3, amount: 2 },
    ],
    [{ column: 5, amount: 8 }],
  ]);
});
it("uses a stable temperature palette with bounded extremes and continuous intermediate colors", () => {
  expect(temperatureInk(-90)).toBe(temperatureInk(-18));
  expect(temperatureInk(65)).toBe(temperatureInk(43));
  expect(temperatureInk(0)).not.toBe(temperatureInk(1));
});

describe("Home atlas contours", () => {
  it("merges a weather front across both dates and forecast leads", () => {
    const path = atlasContour(
      [
        [0.8, 0.9, 0],
        [0.7, 1, 0.8],
        [0, 0.8, 0.6],
      ],
      0.45,
      440,
      38,
    );
    expect(path.match(/M/g)).toHaveLength(1);
    expect(path).toMatch(/Q.+Z$/);
    expect(path).not.toMatch(/NaN|Infinity/);
  });
  it("does not join two separated events or paint absent fields", () => {
    expect(atlasContour([[1, 0, 1]], 0.35, 440, 38).match(/M/g)).toHaveLength(2);
    expect(
      atlasContour(
        [
          [0, 0],
          [0, 0],
        ],
        0.35,
        440,
        38,
      ),
    ).toBe("");
  });
});

it("resolves modest temperature changes, not just heat or cold extremes", () => {
  const field = temperatureBands([
    [{ day: { high: 11 } }, { day: { high: 13 } }, { day: undefined }],
    [{ day: { temperature: 12 } }, { day: { high: 12.5 } }],
  ]);
  expect(field).toMatchObject({ min: 11, max: 13, levels: [11.5, 12, 12.5] });
  expect(field.samples[0][0]).toBeLessThan(field.samples[0][1]);
  expect(field.samples[0][2]).toBe(0);
  expect(temperatureBands([[{ day: {} }]])).toBeNull();
});
