import { describe, expect, it } from "vitest";
import { learnForecastWeights } from "./forecast-auto-trust.js";
import type { HistoricDailyHigh } from "./forecast-calibration.js";
import { blendForecasts } from "./forecast-trust.js";

const rows = (length: number): HistoricDailyHigh[] =>
  Array.from({ length }, (_, i) => ({
    date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10),
    leadDays: 3,
    observedC: 10,
    observationSource: "verified sensor",
    sources: [
      { id: "good", value: 10 },
      { id: "bad", value: 18 },
    ],
  }));
const request = { targetDate: "2025-08-01", leadDays: 3, sources: rows(1)[0]!.sources };

describe("learn forecast weights", () => {
  it("fits only early days, beats equal weights on newer held-out days and reserves fresh calibration data", () => {
    const history = rows(80);
    const result = learnForecastWeights(history, request);
    expect(result.reason).toBe("adopted");
    expect(result.rules).toHaveLength(2);
    expect(result.trainingCount).toBe(32);
    expect(result.validationCount).toBe(16);
    expect(result.trainingThrough).toBe(history[31]!.date);
    expect(result.validationThrough).toBe(history[47]!.date);
    expect(result.baselineMaeC).toBe(4);
    expect(result.candidateMaeC).toBeLessThan(3);
    expect(result.confidenceEligibleAfter).toBe(history[47]!.date);
    expect(result.reservedCalibrationCount).toBe(32);
    expect(blendForecasts(request.sources, { leadDays: 3, metric: "temperature" }, result.rules).mean).toBeCloseTo(
      10 + result.candidateMaeC!,
    );
    expect(blendForecasts(request.sources, { leadDays: 4, metric: "temperature" }, result.rules).mean).toBe(14);
    expect(learnForecastWeights([...history].reverse(), request)).toEqual(result);
  });

  it("does not use reserved calibration outcomes or live forecast values to learn rules", () => {
    const clean = rows(80);
    const modified = clean.map((row, i) => (i < 48 ? row : { ...row, observedC: -35 }));
    expect(
      learnForecastWeights(modified, {
        ...request,
        sources: [
          { id: "good", value: -5 },
          { id: "bad", value: -8 },
        ],
      }),
    ).toEqual(learnForecastWeights(clean, request));
  });

  it("rejects a candidate when recent validation does not repeat its past accuracy", () => {
    const history = rows(40).map((row, i) => (i < 32 ? row : { ...row, observedC: 18 }));
    const result = learnForecastWeights(history, request);
    expect(result).toMatchObject({ reason: "no-validated-improvement", rules: [], confidenceEligibleAfter: null });
    const stable = learnForecastWeights(rows(40), request);
    expect(result.perSource).toEqual(stable.perSource);
    expect(result.candidateMaeC).toBeGreaterThan(stable.candidateMaeC!);
  });

  it("does not learn from other leads, different sets, duplicate days, malformed dates or rows unavailable at issue", () => {
    const base = rows(41);
    const cases = base.map((row, i) => {
      if (i === 0)
        return {
          ...row,
          sources: [
            { id: "good", value: 10 },
            { id: "other", value: 18 },
          ],
        };
      if (i === 1) return { ...row, leadDays: 4 };
      if (i === 2) return { ...row, date: "2025-02-30" };
      if (i === 3) return { ...row, date: "2025-07-29" };
      return row;
    });
    expect(learnForecastWeights(cases, request).reason).toBe("insufficient-evidence");
    expect(learnForecastWeights([...base, { ...base[0]!, observedC: -300 }, base[1]!], request).reason).toBe("insufficient-evidence");
    expect(learnForecastWeights([...base, base[1]!, { ...base[0]!, observedC: -300 }].reverse(), request).reason).toBe(
      "insufficient-evidence",
    );
  });

  it("does not choose between equally accurate sources or assign a confidence score", () => {
    const history = rows(80).map((row) => ({ ...row, observedC: 14 }));
    expect(learnForecastWeights(history, request)).toMatchObject({
      reason: "no-validated-improvement",
      rules: [],
      baselineMaeC: 0,
      candidateMaeC: 0,
    });
  });
});
