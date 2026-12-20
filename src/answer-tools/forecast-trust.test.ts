import { describe, expect, it } from "vitest";
import { blendForecasts, parseTrustRules, type BlendContext } from "./forecast-trust.js";

const context: BlendContext = { metric: "temperature", leadDays: 3, month: 12 };
const inputs = [
  { id: "gfs", value: 12 },
  { id: "ecmwf", value: 20 },
];
const rule = { id: "prefer-gfs", source: "gfs", weight: 3 };

describe("forecast trust", () => {
  it("defaults to equal weights and distinguishes spread from confidence", () => {
    expect(blendForecasts(inputs, context)).toEqual({
      consensusC: 16,
      mean: 16,
      disagreement: { min: 12, max: 20, range: 8, weightedStdDev: 4 },
      sources: [
        { ...inputs[0], weight: 1, share: 0.5, ruleId: null, condition: null },
        { ...inputs[1], weight: 1, share: 0.5, ruleId: null, condition: null },
      ],
    });
  });

  it("supports first applicable rule for each source using inclusive bands, local seasons and nested choices", () => {
    const when = {
      all: [
        { metric: "temperature" },
        { leadDays: { min: 2, max: 3 } },
        { any: [{ months: [11] }, { season: "DJF" }] },
        { consensusC: { min: 16, max: 16 } },
      ],
    };
    const rules = parseTrustRules([
      { ...rule, when },
      { ...rule, id: "gfs-fallback", weight: 0 },
    ]);
    const result = blendForecasts(inputs, context, rules);
    expect(result.mean).toBe(14);
    expect(result.disagreement?.weightedStdDev).toBeCloseTo(Math.sqrt(12));
    expect(result.sources[0]).toMatchObject({ weight: 3, share: 0.75, ruleId: rule.id, condition: when });
    expect(blendForecasts(inputs, { ...context, metric: "apparentTemperature" }, rules).mean).toBe(20);
    expect(blendForecasts(inputs, { ...context, month: 3 }, rules).mean).toBe(20);
    expect(blendForecasts(inputs, { metric: "temperature", leadDays: 3 }, rules).mean).toBe(20);
    expect(blendForecasts(inputs, { ...context, leadDays: 3.01 }, rules).mean).toBe(20);
    expect(blendForecasts(inputs, context, [...rules].reverse()).mean).toBe(20);
  });

  it("keeps actual zero, excludes missing/nonfinite/out-of-range forecasts and renormalizes", () => {
    const result = blendForecasts(
      [
        { id: "gfs", value: 0 },
        { id: "ecmwf", value: null },
        { id: "ukmo", value: NaN },
        { id: "dwd", value: 101 },
        { id: "jma", value: Infinity },
      ],
      context,
      parseTrustRules([{ ...rule, when: { consensusC: { min: 0 } } }]),
    );
    expect(result).toEqual({
      mean: 0,
      disagreement: null,
      sources: [{ id: "gfs", value: 0, weight: 1, share: 1, ruleId: null, condition: null }],
      consensusC: null,
    });
  });

  it("uses raw consensus independently of excluded and weighted contributions", () => {
    const result = blendForecasts(
      inputs,
      context,
      parseTrustRules([
        { ...rule, weight: 0 },
        { id: "warm", source: "ecmwf", weight: 4, when: { consensusC: { max: 17 } } },
      ]),
    );
    expect(result.consensusC).toBe(16);
    expect(result.mean).toBe(20);
    expect(result.disagreement).toBeNull();
    expect(result.sources.map((source) => [source.weight, source.share])).toEqual([
      [0, 0],
      [4, 1],
    ]);
    expect(blendForecasts([], context).mean).toBeNull();
    expect(
      blendForecasts(inputs, context, [
        { ...rule, weight: 0 },
        { id: "ignore-ecmwf", source: "ecmwf", weight: 0 },
      ]).mean,
    ).toBeNull();
  });

  it.each(
    [
      null,
      {},
      [{ ...rule, unexpected: true }],
      [{ ...rule, weight: -1 }],
      [{ ...rule, weight: "1" }],
      [{ ...rule, weight: Infinity }],
      [{ ...rule, when: null }],
      [{ ...rule, when: { months: [] } }],
      [{ ...rule, when: { months: [1, 1] } }],
      [{ ...rule, when: { months: [0] } }],
      [{ ...rule, when: { leadDays: {} } }],
      [{ ...rule, when: { leadDays: { min: 3, max: 2 } } }],
      [{ ...rule, when: { leadDays: { max: 5 }, season: "DJF" } }],
      [{ ...rule, when: { any: [] } }],
      [{ ...rule, when: { expression: "process.exit(1)" } }],
      [{ ...rule, when: { eval: "true" } }],
      [{ ...rule, when: { metric: "not-a-metric" } }],
      [{ ...rule, when: { consensusC: { min: NaN } } }],
      [{ ...rule, when: { season: "winter" } }],
      [rule, rule],
      Array.from({ length: 65 }, (_, i) => ({ ...rule, id: `r${i}` })),
    ].map((input) => [input]),
  )("rejects bad or ambiguous rules: %j", (input) => {
    expect(() => parseTrustRules(input)).toThrow("Forecast trust:");
  });

  it("bounds nesting and total node count and does not call supplied getters or functions", () => {
    let condition: unknown = { season: "DJF" };
    for (let i = 0; i < 6; i++) condition = { all: [condition] };
    expect(() => parseTrustRules([{ ...rule, when: condition }])).toThrow("complexity");
    const group = { any: Array.from({ length: 12 }, () => ({ season: "DJF" })) };
    expect(() => parseTrustRules(Array.from({ length: 20 }, (_, i) => ({ ...rule, id: `r${i}`, when: group })))).toThrow("complexity");
    let called = false;
    const invoke = () => {
      called = true;
      return "DJF";
    };
    expect(() => parseTrustRules([{ ...rule, when: { season: invoke } }])).toThrow("invalid condition");
    expect(() =>
      parseTrustRules([
        {
          ...rule,
          when: {
            get season() {
              return invoke();
            },
          },
        },
      ]),
    ).toThrow("data properties");
    expect(called).toBe(false);
  });

  it("rejects duplicate source IDs rather than counting the same source twice", () => {
    expect(() => blendForecasts([inputs[0]!, inputs[0]!], context)).toThrow("duplicate source");
  });
});
