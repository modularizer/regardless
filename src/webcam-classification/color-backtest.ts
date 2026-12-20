/** Tune bounded numeric rules on old labeled webcam frames, not on the later holdout. */
import type { classifyColors } from "./color.js";
export type ColorEvidence = ReturnType<typeof classifyColors>["evidence"];
export type ColorTarget = "sky" | "snow";
export type ColorLabel = "clear" | "cloudy" | "snow-visible" | "none-visible" | "uncertain";
export interface ColorFrame {
  sha256: string;
  capturedAt: string;
  label: ColorLabel;
  evidence: ColorEvidence;
}
export interface ColorRule {
  threshold: number;
  margin: number;
}
type Class = 0 | 1;
interface Sample {
  at: number;
  truth: Class;
  signal: number | null;
}
const trainingThresholds = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const trainingMargins = [0, 0.04, 0.08, 0.12];
const baselineRules = { sky: { threshold: 0.55, margin: 0.12 }, snow: { threshold: 0.12, margin: 0.06 } };

function evaluate(samples: Sample[], rule: ColorRule) {
  const confusion = { tp: 0, tn: 0, fp: 0, fn: 0, abstainedPositive: 0, abstainedNegative: 0 };
  for (const { truth, signal } of samples) {
    if (signal === null || Math.abs(signal - rule.threshold) <= rule.margin) {
      confusion[truth ? "abstainedPositive" : "abstainedNegative"]++;
      continue;
    }
    const prediction = signal > rule.threshold;
    confusion[truth ? (prediction ? "tp" : "fn") : prediction ? "fp" : "tn"]++;
  }
  const { tp, tn, fp, fn, abstainedPositive, abstainedNegative } = confusion;
  const positive = tp + fn + abstainedPositive,
    negative = tn + fp + abstainedNegative,
    predicted = tp + tn + fp + fn;
  const balancedAccuracy = positive && negative ? (tp / positive + tn / negative) / 2 : null;
  return {
    labels: { total: samples.length, positive, negative },
    coverage: samples.length ? predicted / samples.length : null,
    confusion,
    accuracyOnPredicted: predicted ? (tp + tn) / predicted : null,
    balancedAccuracy,
    sparse: positive < 5 || negative < 5,
  };
}
function validRule(rule: ColorRule) {
  return (
    Number.isFinite(rule.threshold) &&
    Number.isFinite(rule.margin) &&
    rule.threshold >= 0.05 &&
    rule.threshold <= 0.95 &&
    rule.margin >= 0 &&
    rule.margin <= 0.25 &&
    rule.threshold >= rule.margin &&
    rule.threshold + rule.margin <= 1
  );
}
function signalOf(evidence: ColorEvidence, target: ColorTarget): number | null {
  const { sky, ground, daylightUsable } = evidence;
  if (daylightUsable !== true || !sky || !ground || sky.clippedFraction >= 0.3 || sky.darkFraction >= 0.35 || sky.meanLuma < 77)
    return null;
  if (
    target === "snow" &&
    (ground.clippedFraction >= 0.15 ||
      ground.darkFraction >= 0.42 ||
      ground.meanLuma < 66 ||
      (ground.snowLikeFraction > 0.78 && ground.lumaContrast < 6))
  )
    return null;
  const value = target === "sky" ? sky.blueFraction : ground.snowLikeFraction;
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

export function backtestColors(input: { frames: readonly ColorFrame[]; target: ColorTarget; candidate?: ColorRule; trainBefore?: string }) {
  const { frames, target, candidate, trainBefore } = input;
  if ((target !== "sky" && target !== "snow") || !Array.isArray(frames) || frames.length < 1 || frames.length > 10000)
    throw new Error("Choose a color target and between 1 and 10,000 reviewed frames.");
  if (candidate && !validRule(candidate)) throw new Error("Choose a supported numeric threshold and margin within [0, 1].");
  const cutoff = trainBefore === undefined ? undefined : Date.parse(trainBefore);
  if (trainBefore !== undefined && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(trainBefore) || !Number.isFinite(cutoff)))
    throw new Error("Use a valid UTC ISO timestamp for the training cutoff.");
  const positive = target === "sky" ? "clear" : "snow-visible",
    negative = target === "sky" ? "cloudy" : "none-visible";
  const groups = new Map<string, { first: Sample; conflict: boolean }>();
  let uncertain = 0,
    duplicate = 0;
  for (const frame of frames) {
    const at = Date.parse(frame.capturedAt);
    if (!/^[a-f\d]{64}$/.test(frame.sha256) || !Number.isFinite(at))
      throw new Error("Each reviewed frame needs a valid capture timestamp and SHA-256.");
    if (frame.label === "uncertain") {
      uncertain++;
      continue;
    }
    if (frame.label !== positive && frame.label !== negative) throw new Error("A frame label doesn't match the chosen color target.");
    const sample: Sample = { at, truth: frame.label === positive ? 1 : 0, signal: signalOf(frame.evidence, target) };
    const group = groups.get(frame.sha256);
    if (!group) {
      groups.set(frame.sha256, { first: sample, conflict: false });
      continue;
    }
    duplicate++;
    if (sample.truth !== group.first.truth) group.conflict = true;
    if (at < group.first.at) group.first = sample;
  }
  const usable = [...groups.values()]
    .filter((group) => !group.conflict)
    .map((group) => group.first)
    .sort((a, b) => a.at - b.at);
  const conflicting = [...groups.values()].filter((group) => group.conflict).length;
  const boundary = cutoff ?? usable[Math.floor(usable.length * 0.7)]?.at;
  const train = boundary === undefined ? [] : usable.filter((sample) => sample.at < boundary);
  const test = boundary === undefined ? [] : usable.filter((sample) => sample.at >= boundary);
  const baseRule = { ...baselineRules[target] };
  const baseline = { rule: baseRule, train: evaluate(train, baseRule), test: evaluate(test, baseRule) };
  const grid = trainingThresholds.flatMap((threshold) => trainingMargins.map((margin) => ({ threshold, margin }))).filter(validRule);
  const ranked = grid
    .map((rule) => ({ rule, train: evaluate(train, rule) }))
    .sort(
      (a, b) =>
        (b.train.balancedAccuracy ?? -1) - (a.train.balancedAccuracy ?? -1) ||
        (b.train.coverage ?? -1) - (a.train.coverage ?? -1) ||
        Math.abs(a.rule.threshold - baseRule.threshold) - Math.abs(b.rule.threshold - baseRule.threshold) ||
        a.rule.margin - b.rule.margin ||
        a.rule.threshold - b.rule.threshold,
    );
  const shortlisted = baseline.train.sparse ? [] : ranked.slice(0, 5);
  const selected = candidate ? { threshold: candidate.threshold, margin: candidate.margin } : (shortlisted[0]?.rule ?? baseRule);
  return {
    target,
    source: candidate ? "nominated" : shortlisted.length ? "training-grid" : "baseline-fallback",
    split: {
      method: cutoff !== undefined ? "explicit-cutoff-by-first-reviewed-image" : "chronological-70-30-by-first-reviewed-image",
      boundary: boundary === undefined ? null : new Date(boundary).toISOString(),
      trainCount: train.length,
      testCount: test.length,
      uncertainExcluded: uncertain,
      duplicateExcluded: duplicate,
      conflictingImagesExcluded: conflicting,
    },
    baseline,
    candidate: { rule: selected, train: evaluate(train, selected), test: evaluate(test, selected) },
    shortlisted,
    warning:
      "Fixed threshold baseline. Balanced accuracy counts abstentions as misses; sparse folds are not validation. Test only on this holdout once; repeated tuning needs a fresh later holdout.",
  };
}
