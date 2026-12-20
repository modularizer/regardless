import { expect, it } from "vitest";
import { localAskCard } from "./home-ask-intent.js";
import { annualSearchBlocks, filterWeatherDays, linkedCheckOrder, matchSearchStep, parseWeatherSearch, searchBlocks, searchStepDate } from "./weather-search.js";
import { appPagePath } from "./weather-path.js";

const today = "2026-12-18";
it("opens the short path the user asked for, uses a strict operator, and treats missing data as missing", () => {
  const path = "/snow/gt/2/in/latest";
  expect(appPagePath.test(path)).toBe(true);
  const search = parseWeatherSearch(path, today);
  const results = filterWeatherDays(search, [
    { date: today, snowfallCm: 5.08 },
    { date: "2026-12-19", snowfallCm: 7.62 },
    { date: "2026-12-20", snowfallCm: null },
    { date: "2026-12-21", snowfallCm: 0 },
  ]);
  expect(results.matches.map(({day,values})=>[day.date,values[0]])).toEqual([["2026-12-19","3″"]]);
  expect(results.usable).toBe(3);
});

it("combines comparisons, uses explicit units, and defaults to station readings", () => {
  const s = parseWeatherSearch("/high/gte/41/f/and/wind/lt/15/mph/past/last-month", today);
  expect([s.from,s.until,s.estimate]).toEqual(["2026-11-01","2026-11-30",false]);
  const rows = [
    {date:"2026-11-03", kind:"station", high:5, windKmh:12},
    {date:"2026-11-06", kind:"station", high:6, windKmh:30},
    {date:"2026-11-09", kind:"estimate", high:9, windKmh:10},
    {date:"2026-11-10", kind:"forecast", high:9, windKmh:10},
    {date:"2026-11-11", kind:"station", high:null, windKmh:10},
  ];
  expect(filterWeatherDays(s, rows).matches.map(x=>x.day.date)).toEqual(["2026-11-03"]);
  const historical = parseWeatherSearch("/condition/is/fog/past/from/1/2/23/to/1/6/23/estimates",today);
  expect([historical.from,historical.until,historical.estimate]).toEqual(["2023-01-02","2023-01-06",true]);
});

it("selects archive lead and keeps range and public paths bounded", () => {
  expect(parseWeatherSearch("/rain/eq/0/in/archive/2-days-out/last-14-days",today)).toMatchObject({
    scope:"archive",lead:2,from:"2026-12-04",until:"2026-12-17",
  });
  expect(searchBlocks("2026-12-04","2026-12-17")).toEqual([{end:"2026-12-17",count:8},{end:"2026-12-09",count:6}]);
  expect(parseWeatherSearch("/wind/gt/10/in/past",today)).toHaveProperty("error");
  expect(parseWeatherSearch("/snow/gt/2/in/past/last-99-days",today)).toHaveProperty("error");
  expect(parseWeatherSearch("/snow/gt/2/in/past/from/tomorrow",today)).toHaveProperty("error");
  expect(appPagePath.test("/snow/gt/2/in/latest/homeLayout")).toBe(false);
});

it("uses the full archive for last occurrences but honors explicit ranges", () => {
  const search = parseWeatherSearch("/rain/gt/1/in/past", today);
  expect(search).toMatchObject({ from: "1940-01-01", until: "2026-12-17", estimate: false, rolling: true, batch: 366 });
  const example = filterWeatherDays(search, [
    { date: "2026-12-16", kind: "station", rainMm: null, precipitationMm: 60 },
    { date: "2026-12-15", kind: "estimate", rainMm: 70 },
    { date: "2026-10-19", kind: "station", rainMm: 25.4 },
    { date: "2026-06-01", kind: "station", rainMm: 38.1 },
  ]);
  expect(example.matches.map(match => match.values[0])).toEqual(["1.5″"]);
  const parts = searchBlocks(search.from, search.until, search.batch);
  expect(parts.length).toBeGreaterThan(5);
  expect(parts.reduce((sum, block) => sum + block.count, 0)).toBe(search.count);
  const last = parts.at(-1);
  expect(Date.parse(last.end) - (last.count - 1) * 86_400_000).toBe(Date.parse("1940-01-01"));
  expect(parts[0]).toEqual({ end: "2026-12-17", count: 366 });
  expect(parseWeatherSearch("/rain/gt/1/in/past/last-30-days", today)).toMatchObject({ count: 30, rolling: false });
  expect(parseWeatherSearch("/rain/gt/1/in/past/to/2024-01-01", today)).toMatchObject({ rolling: true, until: "2024-01-01" });
});

it("routes the actual Ask question to the unbounded-by-the-user station search without a model", () => {
  expect(localAskCard("when is the last time we received >1inch of rain in a day", { today }))
    .toEqual({ view: "search", path: "/rain/gt/1/in/past" });
  expect(localAskCard("When was the last time we got at least an inch of rain?", { today }))
    .toEqual({ view: "search", path: "/rain/gte/1/in/past" });
  expect(localAskCard("When was the last time we got >1 inch of rain in a day in Portland?", { today })).toBeNull();
});

it("batches measured precipitation by calendar year for consistent source selection", () => {
  expect(annualSearchBlocks("2019-02-25", "2021-01-02")).toEqual([
    { end:"2021-01-02", count:2 }, { end:"2020-12-31", count:366 }, { end:"2019-12-31", count:310 },
  ]);
});

it("checks every nearby observation before picking the closest qualifying daily report", () => {
  const query = parseWeatherSearch("/snow/gt/12/in/past", today);
  const date = "2019-02-25";
  const result = filterWeatherDays(query, [
    { date, kind: "station", snowfallCm: 13, distanceKm: 1 },
    { date, kind: "station", snowfallCm: 35, distanceKm: 8 },
    { date, kind: "station", snowfallCm: 31.8, distanceKm: 4 },
    { date, kind: "station", snowfallCm: 40, distanceKm: 1, reportKind: "storm" },
  ]);
  expect(result.matches.map(match => match.values[0])).toEqual(["12.52″"]);
  expect(result.usable).toBe(1);
  expect(localAskCard("when is the last day we got over a foot of snow", { today }))
    .toEqual({ view: "search", path: "/snow/gt/12/in/past" });
});

it("supports chained days, AND precedence over OR, and evaluates cheaper archive checks first", () => {
  const path = "/snow/gte/1/in/followed-by/prefer-observed/condition/is/clear/and/low/gt/30/f/and/high/gt/50/f/or/high/gt/65/f/2-days-later/prefer-observed/rain/gt/0/in/past";
  const parsed = parseWeatherSearch(path, today);
  expect(appPagePath.test("/here" + path)).toBe(true);
  expect(parsed.steps.map(step=>step.offset)).toEqual([1,3]);
  expect(parsed.steps[0].groups.map(group=>group.length)).toEqual([3,1]);
  expect(searchStepDate("2024-02-28", parsed.steps[1])).toBe("2024-03-02");
  expect(parsed.until).toBe("2026-12-14");
  expect(linkedCheckOrder(parsed.scope, parsed.steps).map(step=>step.offset)).toEqual([3,1]);
  const date = "2026-12-15";
  const warm = { date, kind: "estimate", high: 20, low: 5, condition: "clear" };
  expect(matchSearchStep(parsed, parsed.steps[0], date, [warm]).match.values).toEqual(["clear","41°F","68°F"]);
  const actual = { date, kind: "station", high: 12, low: -5, condition: "clear", daytimeClear: false };
  expect(matchSearchStep(parsed, parsed.steps[0], date, [actual,warm])).toEqual({ match:null, usable:true });
  expect(matchSearchStep(parsed, parsed.steps[0], date, [{ ...actual, high: 22 }]).match.values).toEqual(["71.6°F"]);
});

it("does not consult later comparisons in a failed AND or after a successful OR", () => {
  const query = parseWeatherSearch("/high/lt/32/f/and/wind/gt/10/mph/or/high/gt/50/f/or/low/gt/30/f/past", today);
  const rejectRead = () => { throw new Error("must short circuit"); };
  const row = { date: "2026-12-16", kind: "station", high: 15 };
  Object.defineProperties(row, { windKmh: { get: rejectRead }, low: { get: rejectRead } });
  expect(filterWeatherDays(query, [row]).matches[0].values).toEqual(["59°F"]);
  const long = "/high/gt/50/f" + "/or/high/gt/55/f".repeat(14) + "/past";
  expect(parseWeatherSearch(long,today).groups).toHaveLength(15);
});

it("plans the user's three-day wording without AI, including the inclusive snow threshold", () => {
  const card = localAskCard("when did we last get an inch of snow and the next day was sunny with a lo over 30 degress and a high over 50 degrees, and then it rained the following day", { today });
  const plan = parseWeatherSearch(card.path,today);
  expect(plan.filters[0]).toMatchObject({ op:"gte",name:"snow",amount:1 });
  expect(plan.steps.map(step => [step.offset, step.mode, step.filters.map(filter=>filter.name)]))
    .toEqual([[1,"prefer-observed",["condition","low","high"]],[2,"prefer-observed",["rain"]]]);
  expect(localAskCard("when did we last get an inch of rain", {today}).path).toBe("/rain/gte/1/in/past");
});

it("compares adjacent forecast leads for the same target and treats 15°F as a difference", async () => {
  const { compareForecastDays, parseForecastDifference } = await import("./weather-search.js");
  const spec = parseForecastDifference("/revisions/high/gt/15/f", today);
  const target = "2026-12-18";
  const forecast = (lead, high, source) => ({ lead, days: [{date:target,high,source}] });
  const result = compareForecastDays(spec, [forecast(3, 5, "GFS"), forecast(2, 15, "GFS"), forecast(1, 25, "Other")], []);
  expect(result.compared).toBe(1);
  expect(result.results).toMatchObject([{target,date:"2026-12-16",beforeLead:3,afterLead:2,beforeValue:"41°F",afterValue:"59°F",difference:"+18°F"}]);
  expect(compareForecastDays(spec,[forecast(3, 5, "GFS"),forecast(1, 20, "GFS")],[]).results).toEqual([]);
  const error = parseForecastDifference("/forecast-error/2-days-out/absolute/high/gt/10/f",today);
  const rows = [{lead:2, days:[{date:"2026-12-17", high:15}]}];
  expect(compareForecastDays(error,rows,[{date:"2026-12-17", kind:"estimate", high:5}]).compared).toBe(0);
  expect(compareForecastDays(error,rows,[{date:"2026-12-17", kind:"station", high:5}]).results)
    .toMatchObject([{difference:"-18°F",beforeLead:2,afterValue:"41°F"}]);
  expect(localAskCard("when is the last time a forecast got revised by the hi increasing by over 15 degrees",{today}).path)
    .toBe("/revisions/high/gt/15/f");
});

it("shows a measured quantity once when the same field has both bounds", () => {
  const plan = parseWeatherSearch("/snow/gt/6.5/in/and/snow/lt/7.5/in/past", "2026-12-18");
  const actual = filterWeatherDays(plan, [{date:"2025-03-17",kind:"station",snowfallCm:17}]);
  expect(actual.matches[0].values).toEqual(["6.69″"]);
});
