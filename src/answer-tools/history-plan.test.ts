import { afterEach, describe, expect, it, vi } from "vitest";
import { HistoryPlanError, planHistorySearch } from "./history-plan.js";

const today = "2026-12-16";
const ask = (question: string) => ({ question, today });
const modeled = (fields: Record<string, unknown>) =>
  Response.json({
    status: "completed",
    output: [
      {
        type: "message",
        role: "assistant",
        content: [
          {
            type: "output_text",
            text: JSON.stringify({
              kind: "search",
              date: "2026-12-14",
              metric: "temperature_2m",
              sourceKind: "any",
              startHour: null,
              endHour: null,
              valueChecks: [],
              ...fields,
            }),
          },
        ],
      },
    ],
  });

afterEach(() => vi.unstubAllEnvs());
describe("local past weather interpretation", () => {
  it("passes one validated date and metric with the selected source and hours", async () => {
    expect(await planHistorySearch(ask("How windy was it yesterday evening according to measured readings?"))).toEqual({
      kind: "search",
      date: "2026-12-15",
      metric: "wind_speed_10m",
      sourceKind: "observed",
      startHour: 17,
      endHour: 23,
      parser: "local",
    });
    expect(await planHistorySearch(ask("Temperature yesterday at 7 am"))).toMatchObject({ startHour: 7, endHour: 7, parser: "local" });
    expect(await planHistorySearch(ask("How much did it rain 3 days ago?"))).toMatchObject({
      kind: "search",
      date: "2026-12-13",
      metric: "precipitation",
      sourceKind: "any",
      parser: "local",
    });
    expect(await planHistorySearch(ask("Temperature on 2025-08-15 in the morning from ERA5"))).toMatchObject({
      kind: "search",
      date: "2025-08-15",
      metric: "temperature_2m",
      sourceKind: "estimate",
      startHour: 6,
      endHour: 11,
    });
  });
  it("converts explicitly spoken filters to the same canonical units as exact filters", async () => {
    expect(await planHistorySearch(ask("Wind over 12 mph yesterday evening"))).toMatchObject({
      kind: "search",
      parser: "local",
      startHour: 17,
      endHour: 23,
      values: [{ operator: ">", value: 19.312128 }],
    });
    expect(await planHistorySearch(ask("Temperature below 32 F yesterday"))).toMatchObject({
      kind: "search",
      values: [{ operator: "<", value: 0 }],
    });
    expect(await planHistorySearch(ask("Wind between 12 and 20 mph yesterday"))).toMatchObject({
      kind: "search",
      values: [
        { operator: ">=", value: 19.312128 },
        { operator: "<=", value: 32.18688 },
      ],
    });
    for (const question of [
      "wind above 12 yesterday",
      "wind above 12 mm yesterday",
      "wind above 12 mph or below 8 mph yesterday",
      "precipitation above 12 in the morning yesterday",
      "wind between 20 and 12 mph yesterday",
      "wind not over 12 mph yesterday",
      "did the temperature drop below 32 F yesterday",
      "wind reaching 12 mph yesterday",
    ]) {
      expect(await planHistorySearch(ask(question))).toMatchObject({ kind: "clarify" });
    }
  });
  it("does not assume a place, forecast semantics, or unsupported reading", async () => {
    for (const question of [
      "How warm was it in Seattle yesterday?",
      "rain in portland yesterday",
      "Temperature: 2026-12-12 through 2026-12-15",
      "What did the forecast say about wind yesterday?",
      "snow depth yesterday",
      "winds above 20 yesterday",
      "Temperature on 2026-12-17",
      "How cold was it yesterday for observed and estimated values?",
    ]) {
      expect(await planHistorySearch(ask(question))).toMatchObject({ kind: "clarify" });
    }
    await expect(planHistorySearch({ question: "wind", today: "2026-02-30" })).rejects.toBeInstanceOf(HistoryPlanError);
  });
});
describe("optional model planner", () => {
  it("does not send a transcript without affirmative permission", async () => {
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-only-key");
    const transport = vi.fn<typeof fetch>();
    await planHistorySearch(ask("Show my weather on Monday."), transport);
    expect(transport).not.toHaveBeenCalled();
    await planHistorySearch({ ...ask("Temperature yesterday"), allowCloud: true }, transport);
    expect(transport).not.toHaveBeenCalled();
  });
  it("uses the fixed endpoint, bounded schema and only question plus today", async () => {
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-only-key");
    const transport = vi.fn<typeof fetch>().mockResolvedValue(modeled({ startHour: 8, endHour: 10 }));
    const result = await planHistorySearch(
      { ...ask("How warm was my last Monday between breakfast and brunch?"), allowCloud: true },
      transport,
    );
    expect(result).toMatchObject({ kind: "clarify" }); // multi-part time words cannot be treated as an inferred range
    const valid = await planHistorySearch({ ...ask("What did the thermometer say on Monday morning?"), allowCloud: true }, transport);
    expect(valid).toMatchObject({ kind: "search", parser: "model", startHour: 8, endHour: 10 });
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, options] = transport.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(options?.redirect).toBe("error");
    const body = JSON.parse(String(options?.body)) as { input: string; tools?: unknown };
    expect(body).toMatchObject({
      model: "gpt-6-luna",
      store: false,
      max_output_tokens: 160,
      reasoning: { effort: "none" },
      text: { format: { type: "json_schema", strict: true } },
    });
    expect(JSON.parse(body.input)).toEqual({ question: "What did the thermometer say on Monday morning?", today });
    expect(body.tools).toBeUndefined();
  });
  it("requires a model's comparisons to preserve the spoken threshold", async () => {
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-only-key");
    const request = { ...ask("Temperature below 32 F last Monday"), allowCloud: true };
    for (const valueChecks of [[], ["<30f"], ["<32"], ["<32f", ">6c"]]) {
      expect(await planHistorySearch(request, vi.fn<typeof fetch>().mockResolvedValue(modeled({ valueChecks })))).toMatchObject({
        kind: "clarify",
      });
    }
    expect(await planHistorySearch(request, vi.fn<typeof fetch>().mockResolvedValue(modeled({ valueChecks: ["<32f"] })))).toMatchObject({
      kind: "search",
      values: [{ operator: "<", value: 0 }],
      parser: "model",
    });
  });
  it("fails closed for invalid dates, units, and invented parameters", async () => {
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-only-key");
    for (const fields of [{ date: "2099-01-01" }, { metric: "air_quality" }, { startHour: 24, endHour: 26 }, { sql: "SELECT x" }]) {
      expect(
        await planHistorySearch(
          { ...ask("What did the thermometer say on Monday?"), allowCloud: true },
          vi.fn<typeof fetch>().mockResolvedValue(modeled(fields)),
        ),
      ).toMatchObject({ kind: "clarify" });
    }
  });
});
