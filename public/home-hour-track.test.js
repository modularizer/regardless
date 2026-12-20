import { expect, it } from "vitest";
import { hourlyColumnCount } from "./home-day-tile.js";

it("fits only whole hourly tiles across desktop and phone widths", () => {
  expect(hourlyColumnCount(464, 58, 24)).toBe(8);
  expect(hourlyColumnCount(459, 58, 24)).toBe(7);
  expect(hourlyColumnCount(376, 45, 24)).toBe(8);
});

it("keeps sparse days within their actual count and handles a narrow window", () => {
  expect(hourlyColumnCount(460, 58, 5)).toBe(5);
  expect(hourlyColumnCount(37, 45, 24)).toBe(1);
  expect(hourlyColumnCount(460, 58, 0)).toBe(0);
});
