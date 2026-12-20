/** Optional search-free baseline learner: exactly one candidate is compared to equal weights. */
import type { HistoricDailyHigh } from "./forecast-calibration.js";
import { parseTrustRules, type SourceForecast, type TrustRule } from "./forecast-trust.js";

export interface AutoTrustRequest {
  targetDate: string;
  leadDays: number;
  sources: readonly SourceForecast[];
}
export interface AutoTrustResult {
  rules: TrustRule[];
  reason: "adopted" | "insufficient-evidence" | "no-validated-improvement";
  trainingCount: number;
  validationCount: number;
  trainingThrough: string | null;
  validationThrough: string | null;
  baselineMaeC: number | null;
  candidateMaeC: number | null;
  /** For an adopted policy, calibration must use strictly newer observations. */
  confidenceEligibleAfter: string | null;
  reservedCalibrationCount: number;
  perSource: { id: string; trainingMaeC: number; candidateWeight: number }[];
}

const minTrainingDays = 24;
const validationDays = 16;
const reserveDays = 32;
const maxHistoryDays = 120;
const priorDays = 24;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const mean = (values: readonly number[]) => values.reduce((a, n) => a + n, 0) / values.length;

function dayNumber(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return null;
  return ms / 86_400_000;
}

function sourceMap(sources: readonly SourceForecast[]): Map<string, number> | null {
  if (sources.length > 64) return null;
  const seen = new Set<string>();
  const map = new Map<string, number>();
  for (const source of sources) {
    if (!idPattern.test(source.id) || seen.has(source.id)) return null;
    seen.add(source.id);
    const n = source.value;
    if (typeof n === "number" && Number.isFinite(n) && n >= -120 && n <= 100) map.set(source.id, n);
  }
  return map;
}

/**
 * Inputs must already be same-location verified readings paired to genuine vintages.
 * No optimization on today's forecast values, no regime search, and no assertion
 * that different providers are statistically independent. This reports accuracy,
 * not confidence; chronological holdout was used for selection, not calibration.
 */
export function learnForecastWeights(history: readonly HistoricDailyHigh[], request: AutoTrustRequest): AutoTrustResult {
  const result: AutoTrustResult = {
    rules: [],
    reason: "insufficient-evidence",
    trainingCount: 0,
    validationCount: 0,
    trainingThrough: null,
    validationThrough: null,
    baselineMaeC: null,
    candidateMaeC: null,
    confidenceEligibleAfter: null,
    reservedCalibrationCount: 0,
    perSource: [],
  };
  const target = dayNumber(request.targetDate);
  const requested = sourceMap(request.sources);
  if (
    target === null ||
    !Number.isInteger(request.leadDays) ||
    request.leadDays < 0 ||
    request.leadDays > 90 ||
    !requested ||
    requested.size < 2 ||
    history.length > 840
  )
    return result;
  const ids = [...requested.keys()].sort();
  const issueDay = target - request.leadDays;
  const matches = new Map<string, { vector: number[]; actual: number } | null>();
  for (const row of history) {
    const day = dayNumber(row.date);
    if (day === null || day >= issueDay || row.leadDays !== request.leadDays) continue;
    const recorded = sourceMap(row.sources);
    if (!recorded || recorded.size !== ids.length || !ids.every((id) => recorded.has(id))) continue;
    if (matches.has(row.date)) {
      matches.set(row.date, null);
      continue;
    }
    if (!Number.isFinite(row.observedC) || row.observedC < -120 || row.observedC > 80 || !row.observationSource.trim()) {
      matches.set(row.date, null);
      continue;
    }
    matches.set(row.date, { vector: ids.map((id) => recorded.get(id)!), actual: row.observedC });
  }
  const comparable = [...matches.entries()]
    .flatMap(([date, row]) => (row ? [{ date, ...row }] : []))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-maxHistoryDays);
  if (comparable.length < minTrainingDays + validationDays) return result;
  const reserved = comparable.length >= minTrainingDays + validationDays + reserveDays ? reserveDays : 0;
  const cutoff = comparable.length - reserved;
  const training = comparable.slice(0, cutoff - validationDays);
  const validation = comparable.slice(cutoff - validationDays, cutoff);

  const sourceMaes = ids.map((_, i) => mean(training.map((row) => Math.abs(row.vector[i]! - row.actual))));
  const pooledMae = mean(sourceMaes);
  const weights = sourceMaes.map((mae) => {
    const shrunkMae = (mae * training.length + pooledMae * priorDays) / (training.length + priorDays);
    const weight = Math.min(2, Math.max(0.5, (pooledMae + 1) / (shrunkMae + 1)));
    return Math.round(weight * 1000) / 1000;
  });
  const weightSum = weights.reduce((a, n) => a + n, 0);
  const baselineErrors = validation.map((row) => Math.abs(mean(row.vector) - row.actual));
  const candidateErrors = validation.map((row) =>
    Math.abs(row.vector.reduce((sum, value, i) => sum + (value * weights[i]!) / weightSum, 0) - row.actual),
  );
  const baselineMaeC = mean(baselineErrors);
  const candidateMaeC = mean(candidateErrors);
  const newerHalf = validationDays / 2;
  const adopted =
    baselineMaeC - candidateMaeC >= Math.max(0.25, baselineMaeC * 0.1) &&
    mean(candidateErrors.slice(0, newerHalf)) < mean(baselineErrors.slice(0, newerHalf)) &&
    mean(candidateErrors.slice(newerHalf)) < mean(baselineErrors.slice(newerHalf));

  return {
    rules: adopted
      ? parseTrustRules(
          ids.map((id, i) => ({
            id: `learned-${i + 1}`,
            source: id,
            weight: weights[i],
            when: { all: [{ metric: "temperature" }, { leadDays: { min: request.leadDays, max: request.leadDays } }] },
          })),
        )
      : [],
    reason: adopted ? "adopted" : "no-validated-improvement",
    trainingCount: training.length,
    validationCount: validation.length,
    trainingThrough: training.at(-1)!.date,
    validationThrough: validation.at(-1)!.date,
    baselineMaeC,
    candidateMaeC,
    confidenceEligibleAfter: adopted ? validation.at(-1)!.date : null,
    reservedCalibrationCount: reserved,
    perSource: ids.map((id, i) => ({ id, trainingMaeC: sourceMaes[i]!, candidateWeight: weights[i]! })),
  };
}
