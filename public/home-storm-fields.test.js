import { describe, expect, it } from "vitest";
import { fieldArtOpacity, fitsWeatherArtwork, weatherFieldGroups } from "./home-storm-fields.js";

const reading = (condition, precipitationMm, high = 0, extra = {}) => ({ day: { condition, precipitationMm, high, ...extra } });
const snow = (cm, high) => reading("snow", 25, high, { snowfallCm: cm });
const rain = (mm) => reading("rain", mm);
const blank = { day: null };
const fields = (matrix) => weatherFieldGroups(matrix, () => true);

describe("Weather Fields", () => {
  it("merges adjacent weather icons independent of temperature and intensity", () => {
    const [group] = fields([[snow(1, 10), snow(5, 0), snow(18, -6)]]);
    expect(group.members.map(({ col, amount }) => [col, amount])).toEqual([
      [0, 1],
      [1, 5],
      [2, 18],
    ]);
  });

  it("connects the diagonal of latest forecasts for the same snowstorm", () => {
    const groups = fields([
      [reading("snow", 2, 10, { forecastLead: 1 }), blank, blank],
      [blank, reading("heavySnow", 10, 0, { forecastLead: 2 }), blank],
      [blank, blank, reading("snow", 6, -2, { forecastLead: 3 })],
    ]);
    expect(groups).toMatchObject([
      {
        kind: "snow",
        members: [
          { row: 0, col: 0 },
          { row: 1, col: 1 },
          { row: 2, col: 2 },
        ],
      },
    ]);
  });

  it("does not cross missing cells or combine different weather icons", () => {
    expect(fields([[rain(10), blank, rain(11)]])).toEqual([]);
    expect(fields([[rain(10), snow(11)]])).toEqual([]);
    expect(fields([[rain(8), reading("freezingRain", 8)]])).toEqual([]);
    expect(weatherFieldGroups([[snow(10), snow(11)]], (col) => col !== 0)).toEqual([]);
  });

  it("still groups matching icons when amount is unknown or zero", () => {
    expect(fields([[rain(null), rain(2), rain(0)]])[0].members).toHaveLength(3);
  });

  it("keeps distinct dry icons separate and retains differences in temperature", () => {
    const cl = (high) => reading("overcast", 0, high);
    const su = (high) => reading("mostlyClear", 0, high);
    expect(fields([[cl(6), cl(17), su(6), reading("clear", null, 7)]])).toMatchObject([
      { kind: "cloud", members: [{ col: 0 }, { col: 1 }] },
      { kind: "sun", members: [{ col: 2 }, { col: 3 }] },
    ]);
  });
});

it("checks that artwork fits the interior, not only its center or corners", () => {
  const boxWithHole = (x, y) => x >= 0 && y >= 0 && x <= 60 && y <= 60 && !(x > 26 && x < 34 && y > 25 && y < 35);
  expect(fitsWeatherArtwork(boxWithHole, 4, 5, 19, 27)).toBe(true);
  expect(fitsWeatherArtwork(boxWithHole, -2, 5, 19, 27)).toBe(false);
  expect(fitsWeatherArtwork(boxWithHole, 10, 10, 40, 40)).toBe(false);
});


it("does not use rain or water-equivalent totals to make snow art denser", () => {
  const [group] = fields([[reading("snow", 14), reading("snow", 39)]]);
  expect(group.members.map(({ amount }) => amount)).toEqual([null, null]);
});

it("lifts low-opacity artwork without reversing the age fade", () => {
  expect(fieldArtOpacity(1)).toBe(1);
  expect(fieldArtOpacity(.43)).toBeGreaterThan(.63);
  expect(fieldArtOpacity(.43)).toBeLessThan(fieldArtOpacity(.62));
});

it("can keep the same contours within each year without connecting vertically or diagonally", () => {
  const pair = [
    [snow(2), snow(3), blank],
    [blank, snow(3), snow(4)],
    [snow(3), blank, blank],
  ];
  const defaultGroups = weatherFieldGroups(pair, () => true);
  expect(defaultGroups).toHaveLength(1);
  const annualGroups = weatherFieldGroups(pair, () => true, () => true, { joinRows: false });
  expect(annualGroups.map(group => group.members.map(({ row, col }) => [row, col]))).toEqual([
    [[0, 0], [0, 1]],
    [[1, 1], [1, 2]],
  ]);
});
