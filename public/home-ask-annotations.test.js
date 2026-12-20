import { describe, expect, it } from "vitest";
import { findAskAnnotationTarget, inspectAskWeatherUi, normalizeAskAnnotations } from "./home-ask-annotations.js";

describe("Ask component annotations", () => {
  it("accepts only known targets and effects, strips style and markup, and deduplicates", () => {
    const annotation = { target: "cell", effect: "circle", date: "2024-02-29", lead: 0 };
    expect(normalizeAskAnnotations([
      { ...annotation, selector: "body", style: "position:fixed", text: "<svg>", url: "example.invalid" },
      annotation,
      { ...annotation, date: "2025-02-29" },
      { ...annotation, lead: "0" },
      { ...annotation, lead: 11 },
      { target: "script", effect: "circle" },
      { target: "grid", effect: "url(evil)" },
      { target: "date", effect: "pulse" },
      null,
    ])).toEqual([annotation]);
  });

  it("caps the number of active annotations", () => {
    expect(normalizeAskAnnotations(Array.from({ length: 8 }, (_, i) => ({
      target: "date", effect: "highlight", date: "2024-01-0" + (i + 1),
    })))).toHaveLength(6);
  });

  it("uses exact date and lead keys instead of selecting neighboring or hidden cells", () => {
    const node = (historyCell, hidden = false) => ({ dataset: { historyCell }, closest: () => hidden });
    const old = node("2024-02-29:0", true);
    const day = node("2024-02-29:header");
    const measured = node("2024-02-29:0");
    const forecast = node("2024-02-29:1");
    const root = { querySelectorAll: () => [old, day, measured, forecast] };
    expect(findAskAnnotationTarget(root, { target: "date", date: "2024-02-29" })).toBe(day);
    expect(findAskAnnotationTarget(root, { target: "cell", date: "2024-02-29", lead: 0 })).toBe(measured);
    expect(findAskAnnotationTarget(root, { target: "cell", date: "2024-02-29", lead: 1 })).toBe(forecast);
    expect(findAskAnnotationTarget(root, { target: "cell", date: "2024-02-29", lead: 2 })).toBeUndefined();
  });
});

it("inspects only visible measured and forecast cells, with stable decoration IDs", () => {
  const cell = (key, reading, label, tabIndex = 0) => ({
    dataset: { historyCell: key, gridReading: reading },
    closest: () => null,
    getAttribute: (name) => name === "aria-label" ? label : "do not read",
    tabIndex,
  });
  const header = cell("2024-02-29:header");
  const actual = cell("2024-02-29:0", "station", "Measured · High 42°");
  const forecast = cell("2024-02-29:1", "forecast", "1 day out · High 65°");
  const latest = cell("2024-02-29:-1", "forecast", "Latest forecast · High 41°");
  const offStrip = cell("2024-03-01:1", "forecast", "Off strip", -1);
  const invalid = cell("2024-02-30:0", "estimate", "Invalid date");
  const input = cell("2024-02-29:2", "input", "Unrelated input");
  const grid = {
    closest: () => null,
    querySelector: () => ({ dataset: { selectedColumn: "2024-02-29" } }),
    querySelectorAll: () => [actual, forecast, latest, offStrip, invalid, input],
  };
  const root = { querySelectorAll: (selector) => selector === "#home-week" ? [grid] :
    selector === "#home-week button[data-history-cell]" ? [header] : [] };
  const snapshot = inspectAskWeatherUi({ root });
  expect(snapshot.selectedDate).toBe("2024-02-29");
  expect(snapshot.dates).toEqual(["2024-02-29"]);
  expect(snapshot.cells).toEqual([
    {target: "cell", date: "2024-02-29", lead: 0, reading: "station", label: "Measured · High 42°"},
    {target: "cell", date: "2024-02-29", lead: 1, reading: "forecast", label: "1 day out · High 65°"},
    {target: "cell", date: "2024-02-29", lead: -1, reading: "forecast", label: "Latest forecast · High 41°"},
  ]);
  expect(normalizeAskAnnotations([{ ...snapshot.cells.at(-1), effect: "circle" }])).toEqual([
    { target: "cell", date: "2024-02-29", lead: -1, effect: "circle" },
  ]);
});

it("pages dense grids without truncating or skipping stable keys", () => {
  const rows = Array.from({ length: 24 }, (_, i) => ({
    dataset: { historyCell: `2024-01-${String(i + 1).padStart(2, "0")}:1`, gridReading: "forecast" },
    closest: () => null, tabIndex: 0,
    getAttribute: () => "Forecast summary ".repeat(30),
  }));
  const grid = { closest: () => null, querySelector: () => null, querySelectorAll: () => rows };
  const root = { querySelectorAll: (selector) => selector === "#home-week" ? [grid] : [] };
  let offset = 0;
  const dates = [];
  while (offset !== null) {
    const page = inspectAskWeatherUi({ root, offset });
    expect(page.visibleCount).toBe(24);
    expect(JSON.stringify(page).length).toBeLessThan(2500);
    expect(page.cells.length).toBeGreaterThan(0);
    expect(page.cells.length).toBeLessThanOrEqual(16);
    dates.push(...page.cells.map(({date}) => date));
    offset = page.nextOffset;
  }
  expect(dates).toEqual(rows.map((row) => row.dataset.historyCell.split(":")[0]));
  expect(inspectAskWeatherUi({ root, date: "2024-01-16" }).cells).toHaveLength(1);
});
