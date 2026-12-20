import { describe, expect, it } from "vitest";
import { closeToFieldReference, fieldReferenceRoles } from "./home-storm-traces.js";

const day = (condition, high, precipitationMm = 0, more = {}) => ({
  day: { condition, high, precipitationMm, ...more },
});
const missing = { day: null };
const roles = (matrix) =>
  fieldReferenceRoles(matrix, {
    eligible: (col, row) => Boolean(matrix[row][col]?.day),
    leadForRow: (row) => row,
  });

describe("solid weather fields use the best reference rather than forecast age", () => {
  it("keeps an older similar prediction even when a more recent one differs", () => {
    const matrix = [[missing], [day("snow", 2, 9, { forecastLead: 1 })], [day("clear", 8)], [day("snow", 1, 8)]];
    const status = roles(matrix);
    expect([...status]).toEqual([["0:2", "stale"]]);
  });
  it("compares a finished day to the observed weather rather than the latest forecast", () => {
    const matrix = [[day("overcast", 3, 0, { kind: "station" })], [day("snow", 3, 8)], [day("overcast", 3)]];
    expect([...roles(matrix)]).toEqual([["0:1", "stale"]]);
  });
  it("ignores a partial current reading and uses a known full-day forecast", () => {
    const matrix = [[day("clear", 3, 0, { kind: "current" })], [day("snow", 2, 9)], [day("snow", 2, 8)]];
    expect([...roles(matrix)]).toEqual([]);
  });
  it("does not invent a match from missing facts", () => {
    expect(closeToFieldReference({ windKmh: 10 }, { high: 3 })).toBeNull();
    expect(closeToFieldReference({ condition: "rain", precipitationMm: 11 }, { condition: "rain", precipitationMm: 2 })).toBe(false);
  });
});
