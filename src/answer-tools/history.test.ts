import { expect, it, vi } from "vitest";
import type { Series } from "../weather/model.js";
import { historicalAnswer, parseHistoryFilters } from "./history.js";
const scope = { latitude: 44.0582, longitude: -121.3153, timezone: "America/Los_Angeles" };
const now = new Date("2026-12-16T18:00:00Z");
const series = (kind: "station" | "reanalysis"): Series => ({
  id: kind,
  label: kind === "station" ? "Redmond airport" : "ERA5",
  provider: kind === "station" ? "Iowa Environmental Mesonet" : "Copernicus",
  retrievedAt: now.toISOString(),
  kind,
  issuedAt: null,
  leadDays: null,
  points: [
    { time: "2026-12-15T12:00:00Z", value: 1 },
    { time: "2026-12-15T14:00:00Z", value: 0 },
    { time: "2026-12-15T19:58:00Z", value: 5 },
    { time: "2026-12-15T20:00:00Z", value: 9 },
    { time: "2026-12-15T20:05:00Z", value: null },
  ],
});
it("interprets morning measured wind, keeps zeros, and never substitutes an estimate", async () => {
  const sources = { measured: vi.fn(async () => series("station")), estimate: vi.fn(async () => series("reanalysis")) };
  const { planHistorySearch } = await import("./history-plan.js");
  const r = await historicalAnswer(
    { ...scope, question: "Show yesterday morning’s measured wind" },
    { sources, plan: planHistorySearch },
    now,
  );
  expect(r).toMatchObject({
    status: "found",
    parser: "local",
    filters: { sourceKind: "observed", startHour: 6, endHour: 11 },
    series: [{ kind: "station", retrievalSource: "Iowa Environmental Mesonet", points: [{ value: 0 }, { value: 5 }] }],
  });
  expect(sources.estimate).not.toHaveBeenCalled();
});
it("editable filters skip the model and report absence or failures as gaps", async () => {
  const plan = vi.fn();
  const sources = { measured: vi.fn(async () => null), estimate: vi.fn(async () => series("reanalysis")) };
  const filters = { date: "2026-12-15", metric: "precipitation", sourceKind: "observed" };
  const r = await historicalAnswer({ ...scope, question: "", filters, allowCloud: true }, { sources, plan }, now);
  expect(r).toMatchObject({ status: "missing", parser: "manual", series: [] });
  expect(r.notice).toContain("No estimate was substituted");
  expect(plan).not.toHaveBeenCalled();
  expect(() => parseHistoryFilters({ ...filters, startHour: 22, endHour: 4 }, "2026-12-16")).toThrow("within one");
});

it("exact typed filters skip interpretation and match the same time/source/value bounds", async () => {
  const plan = vi.fn();
  const sources = { measured: vi.fn(async () => series("station")), estimate: vi.fn(async () => series("reanalysis")) };
  const r = await historicalAnswer(
    { ...scope, question: "date:yesterday metric:wind -source:estimate hours:06..11 value:>=0km/h value:<5km/h", allowCloud: true },
    { sources, plan },
    now,
  );
  expect(r).toMatchObject({
    status: "found",
    parser: "structured",
    formattedQuery: "date:2026-12-15 metric:wind source:observed hours:06..11 value:>=0km/h value:<5km/h",
    series: [{ points: [{ value: 0 }] }],
  });
  const none = await historicalAnswer(
    { ...scope, question: "date:yesterday metric:wind source:observed value:>99mph" },
    { sources, plan },
    now,
  );
  expect(none).toMatchObject({
    status: "missing",
    series: [],
    notice: "Records were available, but none met all of those value comparisons.",
  });
  await expect(
    historicalAnswer({ ...scope, question: "date:yesterday metric:wind unknown:foo", allowCloud: true }, { sources, plan }, now),
  ).rejects.toThrow("Unknown filter");
  expect(plan).not.toHaveBeenCalled();
  expect(sources.estimate).not.toHaveBeenCalled();
});
