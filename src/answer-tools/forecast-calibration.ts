/** Replay the current policy on comparable immutable vintages; observed errors, not model agreement, set the interval. */
import { blendForecasts } from "./forecast-trust.js";
import type { ForecastBlend, Metric, SourceForecast, TrustRule } from "./forecast-trust.js";

export interface HistoricDailyHigh {
  date: string;
  leadDays: number;
  sources: SourceForecast[];
  observedC: number;
  observationSource: string;
  vintages?: { family: string; captureId: string; retrievedAt: string; issuedAt: string | null; cutoffAt: string }[];
}
export interface DailyHighRequest {
  date: string;
  leadDays: number;
  sources: SourceForecast[];
}
export interface DailyHighConfidence {
  status: "calibrated" | "insufficient-evidence";
  interval: null | { lowerC: number; upperC: number; nominalCoverage: number };
  evidence: {
    matchedDays: number;
    calibrationDays: number;
    heldOutDays: number;
    fromDate: string | null;
    toDate: string | null;
    observationSources: string[];
    heldOutCoverage: number | null;
    heldOutMaeC: number | null;
    perSource: { id: string; days: number; maeC: number }[];
  };
  reason: string | null;
}
export const confidenceNominalCoverage = 0.8;
export const minimumCalibrationDays = 24;
export const minimumHeldOutDays = 8;
export const maxVerifiedDates = 120;

export function noDailyHighConfidence(reason: string): DailyHighConfidence {
  return {
    status: "insufficient-evidence",
    interval: null,
    evidence: {
      matchedDays: 0,
      calibrationDays: 0,
      heldOutDays: 0,
      fromDate: null,
      toDate: null,
      observationSources: [],
      heldOutCoverage: null,
      heldOutMaeC: null,
      perSource: [],
    },
    reason,
  };
}

const round = (n: number) => Math.round(n * 10) / 10;
const month = (date: string) => Number(date.slice(5, 7));
const sourceSet = (sources: SourceForecast[]) =>
  sources
    .filter((s) => s.value !== null && Number.isFinite(s.value))
    .map((s) => s.id)
    .sort()
    .join("|");
const regime = (blend: ForecastBlend) =>
  JSON.stringify(blend.sources.map(({ id, weight, ruleId }) => ({ id, weight, ruleId })).sort((a, b) => a.id.localeCompare(b.id)));
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

export function calibrateDailyHigh(
  cases: readonly HistoricDailyHigh[],
  request: DailyHighRequest,
  metric: Metric,
  rules: readonly TrustRule[] = [],
): DailyHighConfidence {
  if (metric !== "temperature") return noDailyHighConfidence("No comparable verified daily feels-like highs are available.");
  const today = blendForecasts(request.sources, { metric, leadDays: request.leadDays, month: month(request.date) }, rules);
  if (today.mean === null) return noDailyHighConfidence("There is no complete blended daily high to calibrate.");
  const result = noDailyHighConfidence("Not enough verified days with comparable archived forecasts to estimate confidence.");
  const signature = sourceSet(request.sources),
    targetRegime = regime(today);
  // Constrain selection by coverage, attribution, date and policy before ever inspecting error magnitudes.
  const candidates = cases
    .filter((c) => c.date < request.date && c.leadDays === request.leadDays && sourceSet(c.sources) === signature)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-maxVerifiedDates);
  const counts = new Map<string, number>();
  for (const row of candidates) counts.set(row.date, (counts.get(row.date) ?? 0) + 1);
  const matched = candidates.flatMap((row) => {
    if (
      counts.get(row.date) !== 1 ||
      !Number.isFinite(row.observedC) ||
      row.observedC < -120 ||
      row.observedC > 80 ||
      !row.observationSource
    )
      return [];
    const historical = blendForecasts(row.sources, { metric, leadDays: row.leadDays, month: month(row.date) }, rules);
    return historical.mean !== null && regime(historical) === targetRegime
      ? [{ ...row, error: Math.abs(row.observedC - historical.mean) }]
      : [];
  });
  Object.assign(result.evidence, {
    matchedDays: matched.length,
    fromDate: matched[0]?.date ?? null,
    toDate: matched.at(-1)?.date ?? null,
    observationSources: [...new Set(matched.map((row) => row.observationSource))].sort(),
  });
  if (matched.length) {
    result.evidence.perSource = request.sources.flatMap(({ id, value }) => {
      if (value === null) return [];
      const errors = matched.flatMap((row) => {
        const wx = row.sources.find((s) => s.id === id)?.value;
        return typeof wx === "number" && Number.isFinite(wx) ? [Math.abs(row.observedC - wx)] : [];
      });
      return errors.length ? [{ id, days: errors.length, maeC: round(mean(errors)) }] : [];
    });
  }
  if (matched.length < minimumCalibrationDays + minimumHeldOutDays) return result;
  const heldOutDays = Math.max(minimumHeldOutDays, Math.ceil(matched.length * 0.25));
  const training = matched.slice(0, -heldOutDays),
    holdout = matched.slice(-heldOutDays);
  const sorted = training.map((row) => row.error).sort((a, b) => a - b);
  const rank = Math.ceil((training.length + 1) * confidenceNominalCoverage);
  const radius = sorted[rank - 1]!;
  const coverage = holdout.filter((row) => row.error <= radius).length / heldOutDays;
  Object.assign(result.evidence, {
    calibrationDays: training.length,
    heldOutDays,
    heldOutCoverage: coverage,
    heldOutMaeC: round(mean(holdout.map((row) => row.error))),
  });
  // Suppress the interval if chronological validation shows pronounced undercoverage.
  if (coverage < 0.6) {
    result.reason = "The interval missed too often on newer verified days, so no confidence range is reported.";
    return result;
  }
  result.status = "calibrated";
  // Round outward so publication never narrows the interval that was actually tested.
  result.interval = {
    lowerC: Math.floor((today.mean - radius) * 10 + 1e-9) / 10,
    upperC: Math.ceil((today.mean + radius) * 10 - 1e-9) / 10,
    nominalCoverage: confidenceNominalCoverage,
  };
  result.reason = null;
  return result;
}
