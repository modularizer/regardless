import { describe, expect, it } from "vitest";
import { pageCapturedDay } from "./home-page-captures.js";

describe("published page captures", () => {
  it("keeps local-time hours and unavailable amounts separate", () => {
    const day = pageCapturedDay(
      [
        { validAt: "2026-12-18T08:00:00Z", temperatureC: 1, precipitationProbabilityPct: 80, precipitationMm: 3, windSpeedKmh: 14 },
        { validAt: "2026-12-18T10:00:00Z", temperatureC: -2, condition: "Chance Snow Showers" },
        { validAt: "2026-12-19T08:00:00Z", temperatureC: 40 },
      ],
      "2026-12-18",
      "America/Los_Angeles",
    );
    expect(day).toMatchObject({ high: 1, low: -2, windKmh: 14, precipitationMm: null, snowfallCm: null });
    expect(day?.hourly.slice(0, 3)).toEqual([
      [1, null, null, 14],
      [null, null, null, null],
      [-2, null, null, null],
    ]);
  });

  it("does not turn a single timed value into daily extremes or fabricate a missing day", () => {
    const rows = [{ validAt: "2026-12-18T08:00:00Z", temperatureC: 2 }];
    expect(pageCapturedDay(rows, "2026-12-18", "America/Los_Angeles")).toMatchObject({ high: null, low: null, temperature: 2 });
    expect(pageCapturedDay(rows, "2026-12-19", "America/Los_Angeles")).toBeNull();
  });
});
