import { expect, it } from "vitest";
import { coachIssueAge } from "./forecast-coach.js";

it("follows constant issue-date diagonals, not constant lead-time rows", () => {
  const today = "2026-12-17";
  expect(coachIssueAge("2026-12-18", today, 1)).toBe(0);
  expect(coachIssueAge("2026-12-20", today, 3)).toBe(0);
  expect(coachIssueAge("2026-12-18", today, 2)).toBe(1);
  expect(coachIssueAge("2026-12-20", today, 4)).toBe(1);
  expect(coachIssueAge("2026-12-20", today, 5)).toBe(2);
  expect(coachIssueAge(today, today, 0)).toBeNull();
  expect(coachIssueAge("not a date", today, 1)).toBeNull();
});
