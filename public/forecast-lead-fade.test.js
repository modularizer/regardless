import { expect, it } from "vitest";
import { forecastVintageAge, forecastVintageOpacity, vintageGradient, leadGradient, leadOpacity } from "./forecast-grid.js";

function daysAt(g, x, y) {
  return (10 * ((x - g.x1) * g.dx + (y - g.y1) * g.dy)) / (g.dx * g.dx + g.dy * g.dy);
}
it("fades both early issues and later target days at the same rate", () => {
  const g = leadGradient(427, 41.4, 38, 1, 0);
  expect(daysAt(g, 427, 0)).toBeCloseTo(0);
  expect(daysAt(g, 427 - 41.4, 0)).toBeCloseTo(1);
  expect(daysAt(g, 427, 38)).toBeCloseTo(1);
  expect(daysAt(g, 427 - 41.4, 76)).toBeCloseTo(3);
  expect(leadOpacity(2)).toBeGreaterThan(leadOpacity(6));
  expect(leadOpacity(20)).toBeCloseTo(0.33);
});
it("keeps the lead for the selected future date when zooming to hours", () => {
  const g = leadGradient(427, 41.4, 38, 1 / 24, 5);
  expect(daysAt(g, 427, 0)).toBeCloseTo(5);
  expect(daysAt(g, 427, 38 * 12)).toBeCloseTo(5.5);
  expect(daysAt(g, 427 - 41.4, 38 * 12)).toBeCloseTo(6.5);
});

it("ages by issue date rather than by distance to the target", () => {
  const today = "2026-12-17";
  expect(forecastVintageAge("2026-12-20", today, 3)).toBe(0);
  expect(forecastVintageAge("2026-12-16", today, 1)).toBe(2);
  expect(forecastVintageAge("2026-12-20", today, 5)).toBe(2);
  expect(forecastVintageAge("2026-12-16", today, 0)).toBe(0);
  const g = vintageGradient(1, 8, 440, 38);
  const x = g.x2 - g.x1,
    y = g.y2 - g.y1;
  const at = (col, row) => (10 * (((col + 0.5) * 55 - g.x1) * x + ((row + 0.5) * 38 - g.y1) * y)) / (x * x + y * y);
  expect(at(4, 3)).toBeCloseTo(0);
  expect(at(4, 5)).toBeCloseTo(2);
  expect(at(0, 1)).toBeCloseTo(2);
});

it("keeps the most recent weather crisp and noticeably fades archival forecasts", () => {
  expect(forecastVintageOpacity(0)).toBe(1);
  expect(forecastVintageOpacity(1)).toBeCloseTo(0.92);
  expect(forecastVintageOpacity(2.5)).toBeCloseTo(0.80);
  expect(forecastVintageOpacity(5)).toBeCloseTo(0.62);
  expect(forecastVintageOpacity(7)).toBeCloseTo(0.52);
  expect(forecastVintageOpacity(20)).toBeCloseTo(0.43);
});
