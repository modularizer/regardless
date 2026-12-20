import { expect, it } from "vitest";
import { fieldProfile, wetDensity } from "./home-field-appearance.js";

it("smooths intensity and temperature within the field, retaining local contrasts", () => {
  const cells = [
    { col: 0, row: 0, amount: 4, cloud: 52, high: 2 },
    { col: 1, row: 0, amount: 13, cloud: 78, high: 7 },
  ];
  const profile = fieldProfile(cells, 0, 0, 100, 64);
  const left = profile.at(50, 32, "amount");
  const right = profile.at(150, 32, "amount");
  expect(right - left).toBeGreaterThan(7);
  expect(profile.at(100, 32, "amount")).toBeCloseTo(8.5);
  expect(profile.at(50, 32, "cloud")).toBeLessThan(profile.at(150, 32, "cloud"));
  expect(profile.at(50, 32, "temperature")).toBeLessThan(profile.at(150, 32, "temperature"));
  expect(wetDensity(left)).toBeLessThan(wetDensity(right));
  expect(profile.at(999, 999, "amount")).toBeNull();
});
