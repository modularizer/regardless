import { describe, it, expect } from "vitest";
import { backtestColors, type ColorFrame } from "./color-backtest.js";
function frame(i: number, signal: number, label: ColorFrame["label"], sha = i): ColorFrame {
  const stats = {
    pixels: 120,
    meanLuma: 170,
    lumaContrast: 18,
    blueFraction: signal,
    paleFraction: 0,
    snowLikeFraction: signal,
    clippedFraction: 0,
    darkFraction: 0,
    coloredFraction: 0,
  };
  return {
    sha256: sha.toString(16).padStart(64, "0"),
    capturedAt: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString(),
    label,
    evidence: { sky: stats, ground: stats, daylightUsable: true, scope: "fixture" },
  };
}
describe("historical color rules", () => {
  it("never picks thresholds based on held-out labels and removes later duplicate images", () => {
    const frames = Array.from({ length: 60 }, (_, i) => frame(i, i % 2 ? 0.78 : 0.24, i % 2 ? "clear" : "cloudy"));
    const first = backtestColors({ frames: [...frames, frame(70, 0.78, "clear", 1)], target: "sky" });
    const changed = frames.map((value, i) =>
      i >= 42 ? { ...value, label: value.label === "clear" ? ("cloudy" as const) : ("clear" as const) } : value,
    );
    const second = backtestColors({ frames: changed, target: "sky" });
    expect(first.split).toMatchObject({ trainCount: 42, testCount: 18, duplicateExcluded: 1 });
    expect(first.shortlisted).toHaveLength(5);
    expect(first.candidate.rule).toEqual(second.candidate.rule);
    expect(first.candidate.test.balancedAccuracy).toBe(1);
    expect(second.candidate.test.balancedAccuracy).toBe(0);
  });
  it("uses an explicit cutoff with equality held out and excludes cross-cutoff duplicates", () => {
    const frames = [frame(0, 0.8, "clear"), frame(10, 0.2, "cloudy"), frame(11, 0.8, "clear", 0), frame(12, 0.8, "clear")];
    const out = backtestColors({ frames, target: "sky", trainBefore: frames[1]!.capturedAt, candidate: { threshold: 0.55, margin: 0.1 } });
    expect(out.split).toMatchObject({
      method: "explicit-cutoff-by-first-reviewed-image",
      trainCount: 1,
      testCount: 2,
      duplicateExcluded: 1,
    });
    expect(() => backtestColors({ frames, target: "sky", trainBefore: "yesterday" })).toThrow("UTC ISO");
  });
  it("abstains in unusable frames, records sparse folds, and excludes conflicting labels", () => {
    const dim = frame(3, 0.7, "snow-visible");
    dim.evidence.daylightUsable = false;
    const out = backtestColors({
      target: "snow",
      frames: [
        frame(0, 0.8, "snow-visible"),
        frame(1, 0.05, "none-visible", 0),
        frame(2, 0.9, "uncertain"),
        dim,
        frame(4, 0.1, "none-visible"),
      ],
      candidate: { threshold: 0.2, margin: 0.02 },
    });
    expect(out.source).toBe("nominated");
    expect(out.split).toMatchObject({ conflictingImagesExcluded: 1, uncertainExcluded: 1 });
    expect(out.candidate.train.confusion.abstainedPositive).toBe(1);
    expect(out.candidate.test.sparse).toBe(true);
  });
});
