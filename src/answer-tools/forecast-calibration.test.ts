import { describe, expect, it } from "vitest";
import { calibrateDailyHigh } from "./forecast-calibration.js";
import type { HistoricDailyHigh } from "./forecast-calibration.js";
import { completeLocalDailyHigh } from "./forecast-calibration-archive.js";

const sources = [
  { id: "ecmwf", value: 17 },
  { id: "weather-gov", value: 21 },
];
const target = { date: "2025-12-15", leadDays: 3, sources };
const example = (days: number, error = 2): HistoricDailyHigh[] =>
  Array.from({ length: days }, (_, i) => ({
    date: new Date(Date.UTC(2025, 8, 1 + i)).toISOString().slice(0, 10),
    leadDays: 3,
    sources,
    observedC: 19 + error,
    observationSource: "Same-place instrument's verified local-day record",
  }));

describe("calibrating forecast daily highs", () => {
  it("reports no probability without enough verified outcomes, even with zero model spread", () => {
    const result = calibrateDailyHigh(example(31), target, "temperature");
    expect(result.status).toBe("insufficient-evidence");
    expect(result.interval).toBeNull();
    expect(result.evidence.matchedDays).toBe(31);
    const empty = calibrateDailyHigh([], { ...target, sources: [{ id: "model", value: 19 }] }, "temperature");
    expect(empty.interval).toBeNull();
  });
  it("keeps held-out dates separate and reports how often the interval worked", () => {
    const history = example(40);
    for (const row of history.slice(-3)) row.observedC = 30;
    const confidence = calibrateDailyHigh(history, target, "temperature");
    expect(confidence.interval).toEqual({ lowerC: 17, upperC: 21, nominalCoverage: 0.8 });
    expect(confidence.evidence).toMatchObject({
      heldOutCoverage: 0.7,
      heldOutDays: 10,
      calibrationDays: 30,
      matchedDays: 40,
      heldOutMaeC: 4.7,
      perSource: [
        { id: "ecmwf", days: 40, maeC: 4.7 },
        { id: "weather-gov", days: 40, maeC: 0.7 },
      ],
    });
  });
  it("withholds poorly validated intervals without hiding holdout misses", () => {
    const history = example(40);
    for (const row of history.slice(-7)) row.observedC = 31;
    const confidence = calibrateDailyHigh(history, target, "temperature");
    expect(confidence.interval).toBeNull();
    expect(confidence.evidence.heldOutCoverage).toBe(0.3);
  });
  it("excludes nonmatching source sets, local leads, future outcomes, and conflicting duplicate dates", () => {
    const history = example(40);
    history[0]!.leadDays = 2;
    history[1]!.sources = [sources[0]!];
    history.push({ ...history[2]!, observedC: 35 }, { ...history[3]!, date: "2025-12-18" });
    const confidence = calibrateDailyHigh(history, target, "temperature");
    expect(confidence.evidence.matchedDays).toBe(37);
    expect(calibrateDailyHigh(history, target, "apparentTemperature").evidence.matchedDays).toBe(0);
  });
  it("replays the configured policy, matching the same conditional rule regime", () => {
    const history = example(40);
    history.push(
      ...Array.from({ length: 32 }, (_, i) => ({
        ...history[0]!,
        date: new Date(Date.UTC(2025, 10, 15 + i)).toISOString().slice(0, 10),
        observedC: 30,
      })),
    );
    const confidence = calibrateDailyHigh(history, { ...target, date: "2025-12-20" }, "temperature", [
      { id: "warm-winter", source: "weather-gov", weight: 3, when: { season: "DJF" } },
    ]);
    expect(confidence.evidence).toMatchObject({ matchedDays: 16, fromDate: "2025-12-01" });
    expect(confidence.interval).toBeNull();
  });
  it("honors DST-length days and never treats incomplete or conflicting samples as a high", () => {
    const start = new Date("2025-11-02T07:00:00Z"),
      end = new Date("2025-11-03T08:00:00Z");
    const points = Array.from({ length: 25 }, (_, i) => ({ time: new Date(+start + i * 3600000).toISOString(), value: i }));
    expect(completeLocalDailyHigh(points, start, end)).toBe(24);
    expect(completeLocalDailyHigh(points.slice(1), start, end)).toBeNull();
    expect(completeLocalDailyHigh([...points, { ...points[3]!, value: 12 }, { ...points[3]!, value: 3 }], start, end)).toBeNull();
  });
});
