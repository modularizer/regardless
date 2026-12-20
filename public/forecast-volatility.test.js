import { describe, expect, it } from "vitest";
import { forecastChangeStrength, forecastVolatility, stormArrowAttributes, stormArrowShape, stormArrowY, temperatureEdge, wallBands, wallHalfWidth } from "./forecast-volatility.js";

const entry = (condition, precipitationMm, high = 5) => ({
  day: { high, low: high - 8, precipitationMm, recap: { condition } },
});
const clear = () => entry("clear", 0);
const storm = (mm = 11) => entry("rain", mm);

function shiftedStorm() {
  const cells = Array.from({ length: 8 }, () => Array(6).fill(null));
  // Issue day col – lead = -2: the storm was forecast to land on column 2.
  cells[3][1] = clear();
  cells[4][2] = storm();
  cells[5][3] = clear();
  cells[6][4] = clear();
  // Issue day -1: the same storm is forecast a day later.
  cells[2][1] = clear();
  cells[3][2] = clear();
  cells[4][3] = storm(12);
  cells[5][4] = clear();
  return cells;
}

describe("forecast volatility", () => {
  it("treats significant temperature, precipitation and wind as changes in native SI units", () => {
    expect(forecastChangeStrength({ high: 4 }, { high: 9 })).toBe(1);
    expect(forecastChangeStrength({ low: -6 }, { low: -1 })).toBe(1);
    expect(forecastChangeStrength({ precipitationMm: 1 }, { precipitationMm: 9 })).toBe(1);
    expect(forecastChangeStrength({ recap: { windKmh: 12 } }, { recap: { windKmh: 32 } })).toBe(1);
    expect(forecastChangeStrength({ condition: "rain" }, { condition: "snow" })).toBeGreaterThan(1);
    expect(forecastChangeStrength({ condition: "partlyCloudy" }, { condition: "overcast" })).toBe(0);
  });

  it("uses a vertical edge for adjacent target days and a horizontal edge for adjacent predictions of the same day", () => {
    const matrix = [
      [clear(), clear(), clear()],
      [clear(), storm(), clear()],
      [clear(), clear(), clear()],
    ];
    expect(forecastVolatility(matrix, { showStorms: false }).walls.map(({ direction, row, col }) => [direction, row, col])).toEqual([
      ["vertical", 1, 1],
      ["vertical", 1, 2],
      ["horizontal", 2, 1],
    ]);
  });

  it("allows walls between actuals and never compares actuals vertically in forecast time", () => {
    const matrix = [
      [clear(), storm()],
      [storm(), storm()],
      [storm(), null],
    ];
    expect(forecastVolatility(matrix, { eligible: () => true }).walls).toMatchObject([{ direction: "vertical", row: 0, col: 1 }]);
  });

  it("treats missing values, unknown observations, and masked cells as gaps", () => {
    expect(forecastChangeStrength({ precipitationMm: null }, { precipitationMm: 30 })).toBe(0);
    expect(forecastChangeStrength({ windKmh: 60 }, { high: 3 })).toBe(0);
    expect(forecastVolatility([[], [clear(), null, storm()]]).walls).toEqual([]);
    expect(forecastVolatility([[], [clear(), storm()]], { eligible: (col, row) => row > 0 && col === 1 }).walls).toEqual([]);
  });

  it("links a high-confidence storm displacement along consecutive issuance diagonals", () => {
    const matrix = shiftedStorm();
    expect(forecastVolatility(matrix).moves).toMatchObject([{ source: { row: 4, col: 2 }, target: { row: 4, col: 3 }, issue: -2 }]);
    expect(forecastVolatility(matrix, { showStorms: false }).moves).toEqual([]);
  });

  it("does not treat a new storm, missing former coverage, or a different weather type as a shift", () => {
    const matrix = shiftedStorm();
    matrix[3][2] = null;
    expect(forecastVolatility(matrix).moves).toEqual([]);

    const dissimilar = shiftedStorm();
    dissimilar[4][3] = entry("heavySnow", 10);
    expect(forecastVolatility(dissimilar).moves).toEqual([]);

    const newEvent = shiftedStorm();
    newEvent[4][2] = clear();
    expect(forecastVolatility(newEvent).moves).toEqual([]);
  });

  it("does not call equal lead rows different runs, nor confuse a large intensity change for a shift", () => {
    const matrix = [[], [clear(), storm(), clear(), clear()], [clear(), clear(), storm(), clear()]];
    expect(forecastVolatility(matrix).moves).toEqual([]);
    const wrongIntensity = shiftedStorm();
    wrongIntensity[4][3] = storm(28);
    expect(forecastVolatility(wrongIntensity).moves).toEqual([]);
  });
});

it("tints the high and low halves independently when forecasts diverge", () => {
  const older = { high: 9, low: 1 };
  const newer = { high: 10.5, low: -1 };
  expect(temperatureEdge(newer, older)).toEqual({ tones: ["warm", "cool"], magnitude: 2 });
  const matrix = [[], [{ day: newer }], [{ day: older }]];
  const walls = forecastVolatility(matrix, { opacityAt: (_, row) => (row === 1 ? 0.9 : 0.7) }).walls;
  expect(walls).toMatchObject([{ direction: "horizontal", tone: "warm-cool", row: 2, freshness: 0.8 }]);
});

it("keeps a major temperature change visible when a source boundary rules out storm matching", () => {
  const matrix = [[], [{ day: { high: 0, low: -7.2 } }], [{ day: { high: 10, low: -7.4 } }]];
  const { walls } = forecastVolatility(matrix, { stormEligible: (_col, row) => row > 1 });
  expect(walls).toMatchObject([{ row: 2, col: 0, direction: "horizontal", tone: "cool-neutral", strength: 2 }]);
  expect(forecastVolatility(shiftedStorm(), { stormEligible: (col, row) => col !== 2 || row !== 4 }).moves).toEqual([]);
});

it("never drops major changes from the screen to meet the ordinary border limit", () => {
  const matrix = [[], Array.from({ length: 24 }, () => entry("snow", 4, 0)), Array.from({ length: 24 }, () => entry("snow", 4, 10))];
  expect(forecastVolatility(matrix).walls.filter((wall) => wall.direction === "horizontal")).toHaveLength(24);
});

it("uses one pixel scale and preserves the strength of each connected edge", () => {
  const seventeen = forecastChangeStrength({ high: 51 / 1.8, low: 36 / 1.8 }, { high: 50 / 1.8, low: 19 / 1.8 });
  const eighteen = forecastChangeStrength({ high: 50 / 1.8, low: 19 / 1.8 }, { high: 32 / 1.8, low: 20 / 1.8 });
  const [band] = wallBands([
    { direction: "vertical", col: 2, row: 2, strength: 3.4 },
    { direction: "vertical", col: 2, row: 3, strength: seventeen },
  ]);
  expect(band.samples.map(({ strength }) => strength)).toEqual([3.4, seventeen]);
  expect(wallHalfWidth(eighteen)).toBeGreaterThan(wallHalfWidth(seventeen));
  expect(wallHalfWidth(eighteen) - wallHalfWidth(seventeen)).toBeLessThan(0.1);
});

it("leaves a trace in the newer quiet slot, never on the old issued storm or a missing cell", () => {
  const matrix = shiftedStorm();
  const [confirmed] = forecastVolatility(matrix).moves;
  expect(confirmed.vacated).toEqual([{ col: 2, row: 3, oldRow: 4 }]);
  matrix[3][2] = null;
  expect(forecastVolatility(matrix).moves).toHaveLength(0);
});

it("marks older comparable predictions for the abandoned date, without crossing a gap or kind change", () => {
  const matrix = shiftedStorm();
  matrix[5][2] = storm(10);
  matrix[6][2] = null;
  matrix[7][2] = storm(11);
  expect(forecastVolatility(matrix).moves[0].superseded).toEqual([
    { col: 2, row: 4 },
    { col: 2, row: 5 },
  ]);
  matrix[5][2] = entry("snow", 10);
  expect(forecastVolatility(matrix).moves[0].superseded).toEqual([{ col: 2, row: 4 }]);
});

it("uses no motion arrows when precipitation changes on the same target date", () => {
  const grid = [[], [storm(16), storm(7)], [storm(8), storm(14)]];
  const result = forecastVolatility(grid);
  expect(result.moves).toEqual([]);
  expect(result.walls.some((wall) => wall.direction === "horizontal")).toBe(true);
});

it("draws later moves down even on one lead row, with a tapered arrow only for date shifts", () => {
  const [fromY, toY] = stormArrowY({ col: 2, row: 4 }, { col: 3, row: 4 }, 64);
  expect(toY).toBeGreaterThan(fromY);
  const [earlyFromY, earlyToY] = stormArrowY({ col: 3, row: 4 }, { col: 2, row: 3 }, 64);
  expect(earlyToY).toBeLessThan(earlyFromY);
  const stronger = stormArrowShape(0, 0, 70, 0, 1);
  const weaker = stormArrowShape(0, 0, 70, 0, -1);
  expect(stronger).toMatch(/^M0.00 1.25L/);
  expect(weaker).toMatch(/^M0.00 4.10L/);
  const grid = shiftedStorm();
  grid[4][3] = storm(15);
  const move = forecastVolatility(grid).moves[0];
  expect(stormArrowAttributes(move, "")["data-storm-intensity"]).toBe("strengthened");
});

it("finds a real transfer within an overlapping storm but not a jittering peak", () => {
  const cells = Array.from({ length: 8 }, () => Array(6).fill(null));
  cells[3][1] = clear();
  cells[4][2] = storm(16);
  cells[5][3] = storm(6);
  cells[6][4] = clear();
  cells[2][1] = clear();
  cells[3][2] = storm(6);
  cells[4][3] = storm(15);
  cells[5][4] = clear();
  expect(forecastVolatility(cells).moves).toMatchObject([{ source: { col: 2 }, target: { col: 3 } }]);
  cells[3][2] = storm(14);
  expect(forecastVolatility(cells).moves).toEqual([]);
});

it("matches two distinct storms in one pair of runs without collapsing them", () => {
  const cells = Array.from({ length: 13 }, () => Array(10).fill(null));
  for (let col = 1; col < 9; col++) {
    cells[col + 2][col] = col === 2 ? storm(12) : col === 6 ? entry("snow", 14) : clear();
    cells[col + 1][col] = col === 3 ? storm(16) : col === 7 ? entry("snow", 11) : clear();
  }
  const moves = forecastVolatility(cells).moves;
  expect(moves.map(({ source, target }) => [source.col, target.col]).sort()).toEqual([[2, 3], [6, 7]]);
});
