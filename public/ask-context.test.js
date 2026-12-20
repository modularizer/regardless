import { describe, it, expect } from "vitest";
import { askCalendarDate, resolveFollowup } from "./ask-context.js";
describe("deterministic follow-up context", () => {
  it("resolves calendar shifts including leap days without another timezone conversion", () => {
    expect(askCalendarDate("yesterday", "2024-03-01")).toBe("2024-02-29");
    expect(askCalendarDate("three days ago", "2024-01-01")).toBe("2023-12-29");
    expect(askCalendarDate("tomorrow", "2024-12-31")).toBe("2025-01-01");
    expect(askCalendarDate("2025-02-29")).toBeUndefined();
    expect(askCalendarDate("today or tomorrow", "2024-10-02")).toBeUndefined();
  });
  it("changes only date on a historical follow-up and never invents a new source or threshold", () => {
    const filters = { date: "2024-01-01", metric: "wind", sourceKind: "observed", hours: [6, 9], values: [{ operator: ">=", value: 12 }] };
    const last = { mode: "history", filters };
    expect(resolveFollowup("What about yesterday?", last, "2024-01-03")).toMatchObject({
      mode: "history",
      date: "2024-01-02",
      filters: { ...filters, date: "2024-01-02" },
    });
    expect(resolveFollowup("What about tomorrow?", last, "2024-01-03")).toEqual({ text: "What about tomorrow?" });
    expect(resolveFollowup("What about snow tomorrow?", last, "2024-01-03")).toEqual({ text: "What about snow tomorrow?" });
    expect(filters.date).toBe("2024-01-01");
  });
  it("keeps the sky event on an explicit date follow-up and recognizes snow lead changes only", () => {
    expect(resolveFollowup("And tomorrow?", { mode: "sky", text: "When is moonrise today?" }, "2024-06-10")).toEqual({
      mode: "sky",
      date: "2024-06-11",
      text: "When is moonrise on 2024-06-11",
    });
    expect(resolveFollowup("What about three days out?", { mode: "snow" })).toMatchObject({ mode: "snow", leadDays: 3 });
    expect(resolveFollowup("What about ten days out?", { mode: "snow" })).not.toHaveProperty("mode");
    expect(resolveFollowup("What about three days out?", { mode: "history" })).not.toHaveProperty("mode");
  });
});
