/** Combine same-date highs, then estimate error independently from actually verified history. */
import { blendForecasts, type Condition } from "./forecast-trust.js";
import { learnForecastWeights } from "./forecast-auto-trust.js";
import type { ForecastTrustPolicy } from "./forecast-trust-domain.js";
import type { weeklyForecastEvolutionWith } from "./weekly-forecast-domain.js";
import { calibrateDailyHigh, type HistoricDailyHigh } from "./forecast-calibration.js";

function explanation(condition: Condition | null): string {
  if (!condition) return "All conditions";
  if ("all" in condition) return condition.all.map(explanation).join(" and ");
  if ("any" in condition) return "(" + condition.any.map(explanation).join(" or ") + ")";
  if ("metric" in condition) return condition.metric === "temperature" ? "Air temperature" : "Feels-like temperature";
  if ("season" in condition) return condition.season;
  if ("months" in condition) return "Months " + condition.months.join(", ");
  if ("leadDays" in condition) return "Lead days " + (condition.leadDays.min ?? 0) + "–" + (condition.leadDays.max ?? 90);
  const { min, max } = condition.consensusC;
  return (
    "Unweighted high " +
    [min === undefined ? "" : "≥" + min + " °C", max === undefined ? "" : "≤" + max + " °C"].filter(Boolean).join(" and ")
  );
}
export function forecastBlendWith(
  forecast: Awaited<ReturnType<typeof weeklyForecastEvolutionWith>>,
  policy: ForecastTrustPolicy,
  matched: HistoricDailyHigh[] | null,
  historyProblem: string,
) {
  const metric = forecast.metric === "apparentTemperature" ? "apparentTemperature" : "temperature";
  const auto = policy.autoLearn && policy.rules.length === 0 && forecast.metric === "temperature";
  const days = forecast.days.map(({ date, label }, leadDays) => {
    const sources = forecast.sources.map((source) => ({
      id: source.id,
      value: source.current?.days.find((day) => day.date === date)?.high ?? null,
    }));
    const aged = matched ?? [];
    const learner = auto ? learnForecastWeights(aged, { targetDate: date, leadDays, sources }) : null;
    const learned = learner && learner.rules.length ? learner.rules : null;
    const rules = learned ?? policy.rules;
    const blend = blendForecasts(sources, { metric, leadDays, month: Number(date.slice(5, 7)) }, rules);
    // A validation row used to choose even the fallback cannot also certify its confidence interval.
    const after = learner?.validationThrough;
    const verification = after ? aged.filter((row) => row.date > after) : aged;
    const evidence = matched ? calibrateDailyHigh(verification, { date, leadDays, sources }, metric, rules) : null;
    const interval = evidence?.interval;
    const reason =
      (after && evidence?.status !== "calibrated"
        ? "Not enough independent verified days left after testing the learned policy."
        : evidence?.reason) ?? (!matched ? historyProblem : null);
    return {
      date,
      label,
      leadDays,
      blend: {
        ...blend,
        sources: blend.sources.map((source) => ({
          ...source,
          ruleLabel: source.ruleId
            ? learned
              ? "Learned from verified days"
              : (source.weight === 0 ? "Excluded · " : "Rule · ") + explanation(source.condition)
            : null,
        })),
      },
      learning: learner
        ? {
            enabled: true,
            applied: !!learned,
            reason: learner.reason,
            trainingCount: learner.trainingCount,
            validationCount: learner.validationCount,
            baselineMaeC: learner.baselineMaeC,
            candidateMaeC: learner.candidateMaeC,
          }
        : null,
      confidence: {
        status: interval && evidence?.status === "calibrated" ? "estimated" : "insufficient",
        sampleCount: evidence?.evidence.matchedDays ?? 0,
        interval: interval ? { low: interval.lowerC, high: interval.upperC, coverage: interval.nominalCoverage } : null,
        heldOutDays: evidence?.evidence.heldOutDays ?? 0,
        heldOutCoverage: evidence?.evidence.heldOutCoverage ?? null,
        evidence: evidence?.evidence ?? null,
        perSource: evidence?.evidence.perSource ?? [],
        reason,
      },
    };
  });
  return {
    asOf: forecast.asOf,
    policyRevision: policy.revision,
    unit: forecast.unit,
    metric,
    metricLabel: forecast.dailyHighLabel,
    days,
    sourceLabels: Object.fromEntries(forecast.sources.map((source) => [source.id, source.label])),
    notices: forecast.notices.filter((note) => !note.includes("earlier captures")),
  };
}
