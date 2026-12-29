import { fahrenheit, temp } from "./same-date-weather.js";
import { relevantAirQuality } from "./home-precipitation.js";
import { describe, expect, it } from "vitest";
import {
  annualForecastRows,
  annualYearLabel,
  availableWeatherRows,
  FORECAST_ZOOM,
  forecastZoomLevel,
  visibleForecastDepth,
  isFinalWeatherCell,
  readingInHistoryRow,
  searchMatchActual,
} from "./home-forecast-history.js";
import {
  dailyCellPreview,
  hourTooltipText,
  hourlyLightPlan,
  hourlyReadingText,
  temperatureLineColor,
  weatherChartScale,
} from "./home-weather-preview.js";

describe("Forecast grid zoom", () => {
  it("uses larger mobile defaults and respects an explicit history depth", () => {
    expect(FORECAST_ZOOM[forecastZoomLevel(undefined, undefined, true)]).toEqual({ columns: 4, days: 5 });
    expect(FORECAST_ZOOM[forecastZoomLevel(undefined, undefined, false)]).toEqual({ columns: 8, days: 10 });
    expect(forecastZoomLevel(3, 3, true)).toBe(0);
    expect(forecastZoomLevel(undefined, 2, true)).toBe(2);
    expect(forecastZoomLevel(undefined, 99, true)).toBe(1);
  });
  it("ignores preloaded offscreen dates but preserves the latest lead for each visible future date", () => {
    const stack = [
      { date: "today", forecastLead: 0 },
      { date: "near", forecastLead: 2 },
      { date: "far", forecastLead: 9 },
    ];
    expect(visibleForecastDepth(3, stack, ["today", "near"])).toBe(3);
    expect(visibleForecastDepth(3, stack, ["far"])).toBe(9);
  });
});

describe("Home forecast row alignment", () => {
  const today = "2026-12-17";
  const archived = { high: 9 };
  it("reserves row zero for completed dates, not today's or future forecasts", () => {
    const station = { date: "2026-12-16", high: 3, kind: "station" };
    expect(readingInHistoryRow(station, today, 0, archived)).toBe(station);
    expect(readingInHistoryRow({ date: today, high: 8, forecastLead: 0 }, today, 0, archived)).toBeNull();
    expect(readingInHistoryRow({ date: "2026-12-20", high: 8, forecastLead: 3 }, today, 0, archived)).toBeNull();
  });

  it("uses only current conditions in today’s actual cell and marks them as partial", () => {
    const date = { date: today, high: 28, forecastLead: 0 };
    const current = { temperature: 6, condition: "rain", time: today + "T09:30", source: "Open-Meteo · Current estimate" };
    const result = readingInHistoryRow(date, today, 0, archived, current);
    expect(result).toEqual({ ...current, kind: "current" });
    expect(result).not.toHaveProperty("high");
    expect(dailyCellPreview(result, today, 0, today)).toMatchObject({ label: "So far today", source: current.source, missing: "" });
    expect(readingInHistoryRow(date, today, 0, archived, { ...current, time: "2026-12-16T23:45" })).toBeNull();
    expect(readingInHistoryRow({ date: "2026-12-18" }, today, 0, archived, current)).toBeNull();
  });

  it("moves the newest forecast to its matching lead, preserving the other archived leads", () => {
    const latest = { date: "2026-12-20", high: 8, forecastLead: 3 };
    expect(readingInHistoryRow(latest, today, 3, archived)).toBe(latest);
    expect(readingInHistoryRow(latest, today, 2, archived)).toBeNull();
    expect(readingInHistoryRow(latest, today, 4, archived)).toBe(archived);
    expect(readingInHistoryRow({ ...latest, high: null }, today, 3, archived)).toBe(archived);
  });
});

it("uses normal cards only for actuals and current forecasts in Art", () => {
  expect(isFinalWeatherCell({ high: 4, kind: "station" }, 0)).toBe(true);
  expect(isFinalWeatherCell({ temperature: 4, kind: "current" }, 0)).toBe(true);
  expect(isFinalWeatherCell({ high: 4, forecastLead: 2 }, 2)).toBe(true);
  expect(isFinalWeatherCell({ high: 4 }, -1)).toBe(true);
  expect(isFinalWeatherCell({ high: 4 }, 2)).toBe(false);
  expect(isFinalWeatherCell(null, 0)).toBe(false);
});

it("drops empty forecast rows without renumbering or counting off-screen forecasts", () => {
  const levels = [0, 1, 2, 3, 4];
  const blank = { date: "2026-12-17", high: null };
  const matrix = [
    [{ temperature: 0 }, null, blank, { condition: "snow" }, null],
    [null, null, { high: 4 }, null, null],
  ];
  expect(availableWeatherRows(levels, matrix, (col) => col === 0)).toEqual([
    { lead: 0, row: 0 },
    { lead: 3, row: 3 },
  ]);
  expect(availableWeatherRows(levels, matrix, (col) => col === 1)).toEqual([{ lead: 2, row: 2 }]);
});

it("sets readable display-unit tick marks without clipping hourly extrema", () => {
  expect(weatherChartScale(0, 0.084)).toEqual({ low: 0, high: 0.1, ticks: [0, 0.05, 0.1] });
  expect(weatherChartScale(0, 16)).toEqual({ low: 0, high: 20, ticks: [0, 10, 20] });
  expect(weatherChartScale(47, 53)).toEqual({ low: 45, high: 55, ticks: [45, 47.5, 50, 52.5, 55] });
  expect(weatherChartScale(32, 32)).toEqual({ low: 32, high: 33, ticks: [32, 33] });
});

it("keeps fixed temperature colors independent of the chart's own range", () => {
  const thresholds = [-0.01, 0, 31.99, 32, 63.99, 64, 96, 96.01];
  const colors = thresholds.map(temperatureLineColor);
  expect(new Set(colors).size).toBe(5);
  expect(colors[1]).toBe(colors[2]);
  expect(colors[3]).toBe(colors[4]);
  expect(colors[5]).toBe(colors[6]);
  expect(colors[6]).not.toBe(colors[7]);
});

it("keeps moderate AQI out of the weather calendar", () => {
  expect([undefined, 0, 55, 100, 101, 150].map(relevantAirQuality)).toEqual([false, false, false, false, true, true]);
});

it("converts metric source temperatures the same way in cells and on chart axes", () => {
  expect([-40, -15, 0, 10, 20, 100].map(fahrenheit)).toEqual([-40, 5, 32, 50, 68, 212]);
  expect([-15, 0, 20].map(temp)).toEqual(["5°", "32°", "68°"]);
});

it("puts the four solar markers and shaded intervals on the hovered day's clock", () => {
  const day = {
    date: "2026-12-20",
    timezone: "America/Los_Angeles",
    dayStartAt: "2026-12-20T08:00:00Z",
    dayEndAt: "2026-12-21T08:00:00Z",
    civilDawnAt: "2026-12-20T15:00:00Z",
    sunriseAt: "2026-12-20T15:30:00Z",
    sunsetAt: "2026-12-21T00:30:00Z",
    civilDuskAt: "2026-12-21T01:00:00Z",
    sunUpAtStart: false,
    civilLightAtStart: false,
  };
  const plan = hourlyLightPlan(day, 24);
  expect(plan.events.map(({ time }) => time)).toEqual(["7:00a", "7:30a", "4:30p", "5:00p"]);
  expect(plan.events.map(({ at }) => at)).toEqual([7 / 24, 7.5 / 24, 16.5 / 24, 17 / 24]);
  expect(plan.bands.map(({ tone }) => tone)).toEqual(["night", "twilight", "day", "twilight", "night"]);
});

it("keeps daylight shading on 23-hour and all-night dates without inventing crossings", () => {
  const dst = {
    date: "2026-03-08",
    timezone: "America/Los_Angeles",
    dayStartAt: "2026-03-08T08:00:00Z",
    dayEndAt: "2026-03-09T07:00:00Z",
    civilLightAtStart: false,
    sunUpAtStart: false,
    sunriseAt: "2026-03-08T15:30:00Z",
  };
  expect(hourlyLightPlan(dst, 23).events[0]).toMatchObject({ time: "8:30a", at: 7.5 / 23 });
  expect(hourlyLightPlan(dst, 24).events[0]).toMatchObject({ time: "8:30a", at: 8.5 / 24 });
  expect(hourlyLightPlan({ ...dst, sunriseAt: null }, 23).bands).toEqual([{ from: 0, to: 1, tone: "night" }]);
});

describe("Comparison years use the forecast date columns", () => {
  it("preserves historical dates and empty leap days when indexing a forecast window", () => {
    const pack = annualForecastRows({
      source: "ERA5",
      columns: ["2024-02-29", "2024-03-01"],
      rows: [
        {
          yearsAgo: 1,
          cells: [
            { date: null, weather: null },
            { date: "2023-03-01", weather: { high: 0, precipitationMm: 0 } },
          ],
        },
      ],
    });
    expect(pack?.leads).toEqual([0, 1]);
    expect(pack?.byDate.get("2024-02-29")?.get(1)).toBeNull();
    expect(pack?.byDate.get("2024-03-01")?.get(1)).toMatchObject({
      date: "2023-03-01",
      high: 0,
      precipitationMm: 0,
      source: "ERA5",
      kind: "estimate",
    });
    expect(annualYearLabel(["2026-12-29", "2027-01-01"], 1)).toBe("2025/26");
  });
});

it("can mark abrupt changes in both directions on every adjacent year without drawing storm arrows", async () => {
  const { forecastVolatility } = await import("./forecast-volatility.js");
  const c = (high, condition) => ({ day: { high, low: high - 8, condition } });
  const matrix = [
    [c(4, "snow"), c(21, "clear")],
    [c(24, "clear"), c(2, "snow")],
  ];
  const options = { eligible: () => true, showStorms: false, firstHorizontalRow: 1 };
  const yearChanges = forecastVolatility(matrix, options);
  expect(yearChanges.walls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ direction: "vertical", row: 0, col: 1 }),
      expect.objectContaining({ direction: "horizontal", row: 1, col: 0 }),
    ]),
  );
  expect(yearChanges.moves).toEqual([]);
  expect(
    forecastVolatility(matrix, { ...options, firstHorizontalRow: undefined }).walls.every((wall) => wall.direction === "vertical"),
  ).toBe(true);
});

it("labels the shared cursor in local time, including both instances of a repeated hour", () => {
  expect(hourTooltipText(13, 24)).toBe("1:00 PM");
  const fallBack = { timezone: "America/Los_Angeles", dayStartAt: "2026-11-01T07:00:00Z" };
  expect(hourTooltipText(1, 25, fallBack)).toBe("1:00 AM PDT");
  expect(hourTooltipText(2, 25, fallBack)).toBe("1:00 AM PST");
  expect(hourTooltipText(2, 23)).toBe("+2 h since midnight");
});

it("distinguishes zero precipitation, a trace amount, and no hourly reading", () => {
  const rain = { bars: true, unit: "″" };
  expect(hourlyReadingText(rain, 0)).toBe("0″");
  expect(hourlyReadingText(rain, 0.0002)).toBe("<0.001″");
  expect(hourlyReadingText(rain, null)).toBe("—");
  expect(hourlyReadingText({ unit: "°F" }, 32)).toBe("32°F");
});

it("retains historical temperatures next to measured precipitation without calling them observations", () => {
  const date = "2022-11-28";
  const gauge = { date, kind: "station", rainMm: 38.1, snowfallCm: 0, source: "NOAA gauge" };
  const estimate = {
    date,
    kind: "estimate",
    high: 2.78,
    low: -3.89,
    windKmh: 22.5,
    rainMm: 4,
    hourly: [[2]],
    source: "ERA5 historical estimate",
  };
  const mixed = searchMatchActual(estimate, gauge);
  expect(mixed).toMatchObject({ high: 2.78, low: -3.89, rainMm: 38.1, snowfallCm: 0, temperatureEstimated: true });
  expect(mixed.hourly).toBeUndefined();
  expect(dailyCellPreview(mixed, date, 0, "2026-12-18")).toMatchObject({
    label: "Measured precipitation · Other readings estimated",
    source: "NOAA gauge + ERA5 historical estimate",
  });
  expect(searchMatchActual({ ...estimate, kind: "station", rainMm: null }, gauge)).toMatchObject({
    kind: "station",
    high: estimate.high,
    rainMm: gauge.rainMm,
    estimatedContext: false,
  });
  expect(searchMatchActual({ date, kind: "missing" }, gauge)).toBe(gauge);
  expect(searchMatchActual({ ...estimate, date: "2022-11-29" }, gauge).rainMm).toBe(4);
});
