import { describe, expect, it } from "vitest";
import { HistoryPlanError } from "./history-plan.js";
import { formatHistoryQuery, parseHistoryQuery } from "./history-query.js";

const today = "2026-12-16";
describe("formatted history search", () => {
  it("leaves plain questions and ordinary clock times with the natural-language planner", () => {
    expect(parseHistoryQuery("How windy was it at 11:00 yesterday?", today)).toBeUndefined();
  });
  it("resolves dates and translates comparison units with repeated filters", () => {
    const filters = parseHistoryQuery('date:yesterday METRIC:Wind -source:estimate hours:06..11 value:>=12mph value:"< 30 km/h"', today)!;
    expect(filters).toEqual({
      date: "2026-12-15",
      metric: "wind_speed_10m",
      sourceKind: "observed",
      startHour: 6,
      endHour: 11,
      values: [
        { operator: ">=", value: 19.312128 },
        { operator: "<", value: 30 },
      ],
    });
    expect(parseHistoryQuery(formatHistoryQuery(filters), today)).toEqual(filters);
  });
  it("preserves zero, signed readings and non-equality", () => {
    expect(parseHistoryQuery("date:yesterday metric:temperature hour:0 value:!=32F value:<=-4C", today)).toMatchObject({
      startHour: 0,
      endHour: 0,
      values: [
        { operator: "!=", value: 0 },
        { operator: "<=", value: -4 },
      ],
    });
    expect(parseHistoryQuery("date:yesterday metric:precipitation value:>0.1in", today)?.values).toEqual([{ operator: ">", value: 2.54 }]);
  });
  it.each([
    "date:2026-12-16 metric:wind",
    "date:2025-02-29 metric:wind",
    "date:yesterday metric:wind hours:11..06",
    "date:yesterday metric:wind value:10F",
    "date:yesterday metric:wind source:any -source:estimate",
    "date:yesterday metric:wind bad:x",
    "date:yesterday metric:wind value:>=1foo",
    "date:yesterday metric:wind junk",
    "date:yesterday metric:wind value:10000mph",
    "date:yesterday metric:wind value:1 value:2 value:3 value:4 value:5",
    'date:yesterday metric:"wind"value:2',
    "date:",
    "metric:wind",
    "foo:x",
  ])("rejects malformed syntax explicitly: %s", (query) => expect(() => parseHistoryQuery(query, today)).toThrow(HistoryPlanError));
});
