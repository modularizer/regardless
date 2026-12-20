import { expect, it } from "vitest";
import { assessForecastChange, parseForecastWatchDraft, type ForecastWatchReading } from "./forecast-watch-domain.js";

const time = +new Date("2026-01-07T12:00:00Z");
function reading(id: string, hour: number, value: number, issued?: number): ForecastWatchReading {
  const moment = (n: number) => new Date(time + n * 3_600_000);
  return { id, value, at: moment(hour), issuedAt: issued === undefined ? null : moment(issued) };
}

it("reports a threshold crossing against the preceding forecast but not a gap longer than six hours", () => {
  const before = reading("1", 0, 2);
  expect(assessForecastChange(null, before, 3)).toBe("baseline");
  expect(assessForecastChange(before, reading("2", 1, 4.99), 3)).toBe("baseline");
  expect(assessForecastChange(before, reading("2", 1, 5), 3)).toBe("notice");
  expect(assessForecastChange(before, reading("2", 1, -1), 3)).toBe("notice");
  expect(assessForecastChange(before, reading("2", 6.001, 20), 3)).toBe("baseline");
});
it("ignores replays and an older model issue even when captured later", () => {
  const before = reading("1", 1, 2, 0);
  expect(assessForecastChange(before, reading("1", 1, 7, 0), 3)).toBe("ignore");
  expect(assessForecastChange(before, reading("2", 2, 7, -1), 3)).toBe("ignore");
  expect(assessForecastChange(before, reading("2", 0, 7), 3)).toBe("ignore");
});
it("resolves a typed local target to UTC and rejects unsafe or ambiguous drafts", () => {
  const config = { latitude: 44, longitude: -121, timezone: "America/Los_Angeles", localTime: "2026-01-08T15:00", thresholdC: 2 };
  expect(parseForecastWatchDraft(config, new Date(time)).targetAt).toBe("2026-01-08T23:00:00.000Z");
  expect(() => parseForecastWatchDraft({ ...config, ownerId: "unexpected" }, new Date(time))).toThrow();
  expect(() => parseForecastWatchDraft({ ...config, timezone: "Invalid" }, new Date(time))).toThrow(/time zone/);
});
