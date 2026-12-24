import { expect, it } from "vitest";
import { hourlyColumnCount, homeHourlyBlockLabel } from "./home-day-tile.js";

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

it("uses short consistent ranges across noon and midnight",()=>{expect(homeHourlyBlockLabel(6)).toBe("6–8a");expect(homeHourlyBlockLabel(10)).toBe("10a–12p");expect(homeHourlyBlockLabel(22)).toBe("10p–12a");expect(homeHourlyBlockLabel(-2)).toBe("10p–12a");});
