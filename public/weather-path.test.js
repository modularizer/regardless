import { expect, it } from "vitest";
import { formatWeatherPath, parseWeatherPath, resolveWeatherDate, weatherPagePath, appPagePath, parseKnotPath } from "./weather-path.js";

it("reads unpadded, padded, ISO, and written-out calendar dates without rollover", () => {
  for (const [input, expected] of [
    ["1/30/2024", "2024-01-30"],
    ["03/31/2025", "2025-03-31"],
    ["2026-03-27", "2026-03-27"],
    ["2025/3/31", "2025-03-31"],
    ["january-30th-2024", "2024-01-30"],
    ["27-mar-2026", "2026-03-27"],
    ["jan/25/2012", "2012-01-25"],
    ["jan/25/12", "2012-01-25"],
    ["01/25/12", "2012-01-25"],
    ["1/25/12", "2012-01-25"],
    ["1/2/3", "2003-01-02"],
    ["jan/02/2003", "2003-01-02"],
    ["2/29/2024", "2024-02-29"],
    ["2/29/2025", null],
    ["4/31/2025", null],
  ])
    expect(resolveWeatherDate(input, "2026-12-18"), input).toBe(expected);
});

it("anchors natural and compact dates to the selected place's calendar", () => {
  for (const [input, expected] of [
    ["today", "2026-03-31"],
    ["yesterday", "2026-03-30"],
    ["tomorrow", "2026-04-01"],
    ["1d", "2026-03-30"],
    ["+2d", "2026-04-02"],
    ["2-weeks-ago", "2026-03-17"],
    ["in-3-days", "2026-04-03"],
    ["last-friday", "2026-03-27"],
    ["next-friday", "2026-04-03"],
    ["last-week", "2026-03-23"],
    ["1w", "2026-03-24"],
    ["1mo", "2026-02-28"],
    ["1y2mo3d", "2025-01-28"],
    ["in-1d-ago", null],
    ["1m-garbage", null],
  ])
    expect(resolveWeatherDate(input, "2026-03-31"), input).toBe(expected);
});

it("round-trips readable cell and view slugs and rejects unrelated routes", () => {
  expect(formatWeatherPath("2026-03-27", { cell: "2d" })).toBe("2026-03-27/2-days-out");
  const path = formatWeatherPath("1/30/2024", { cell: "latest", at: "2024-01-30T18:00:00Z", view: "cells", forecast: "gfs", hours: 6 });
  expect(parseWeatherPath("/" + path)).toEqual({
    date: "1/30/2024",
    view: { cell: "latest", at: "2024-01-30T18:00:00Z", view: "cells", forecast: "gfs", hours: "6" },
  });
  expect(parseWeatherPath("/today/forecast-history")?.view).toEqual({ view: "fields" });
  expect(parseWeatherPath("/jan/25/12/2-days-out")).toEqual({ date: "jan/25/12", view: { cell: "2d" } });
  expect(parseKnotPath("/knots/square/2")).toEqual({ knot: "square", step: 2 });
  expect(appPagePath.test("/knots/square/2")).toBe(true);
  expect(appPagePath.test("/knots/square/homeLayout")).toBe(false);
  expect(parseWeatherPath("/yesterday/past-years/year-2023/all-years")).toEqual({
    date: "yesterday",
    view: { view: "years", cell: "year-2023", years: "all" },
  });
  for (const path of ["/homeLayout", "/today/homeLayout", "/today/%2e%2e/mcp", "/model-gfs", "/2024/2/29/admin"])
    expect(weatherPagePath.test(path), path).toBe(false);
});

it("uses exactly 100 years for short years, ending next calendar year", () => {
  for (const [path, reference, expected] of [
    ["jan/25/27", "2026-12-31", "2027-01-25"],
    ["01/25/28", "2026-12-31", "1928-01-25"],
    ["1/25/28", "2027-01-01", "2028-01-25"],
    ["jan/25/29", "2027-12-31", "1929-01-25"],
    ["1/2/3", "2026-12-18", "2003-01-02"],
    ["1/1/00", "2099-12-31", "2100-01-01"],
    ["2/29/00", "2099-12-31", null],
    ["1928-01-25", "2027-01-01", "1928-01-25"],
  ])
    expect(resolveWeatherDate(path, reference), `${path} as of ${reference}`).toBe(expected);
});

it("round-trips a choice of nonconsecutive comparison years", () => {
  const url = formatWeatherPath("2026-12-14", { view: "years", years: "2019,2007,2002,2001" });
  expect(parseWeatherPath("/" + url)).toEqual({ date: "2026-12-14", view: { view: "years", years: "2019,2007,2002,2001" } });
});

it("round trips the zoomed five-day forecast history", () => {
  expect(parseWeatherPath("/today/5-day-history")?.view.days).toBe("5");
  expect(formatWeatherPath("today", { days: 5 })).toBe("today/5-day-history");
});
