import { test } from "vitest";
import assert from "node:assert/strict";
import { page, parse } from "./weather-forecast.js";
const place = { latitude: 51.5, longitude: -0.17, timezone: "Europe/London", name: "London" };
const moment = new Date("2026-12-18T18:00:00Z");
const row = (name: string, markup: string) => '<tr class="forecast-table__row" data-row="' + name + '"><th></th>' + markup + "</tr>";
const geo =
  '<span class="geo"><span class="latitude" title="51.50">51.50&deg; N</span> <span class="longitude" title="-0.17">0.17&deg; W</span></span>';
const temps = (values: number[]) =>
  values
    .map((v) => '<td class="forecast-table__cell"><div class="temp-value" data-value="' + v + '"><span>10</span></div></td>')
    .join("");
const fixture =
  geo +
  '<table class="forecast-table__table forecast-table__table--content groups-16" data-content=""><thead>' +
  row(
    "days",
    '<td class="forecast-table-days__cell" colspan="1" data-column-head="" data-date="2026-12-18">18</td><td colspan="2" data-column-head="" data-date="2026-12-19">19</td>',
  ) +
  "</thead><tbody>" +
  row("temperature-max", temps([9.9, 8.3, 9.1])) +
  row("temperature-min", temps([8.7, 4.5, 3.2])) +
  row("wind", [10, 15, 5].map((v) => '<td><div class="wind-icon" data-speed="' + v.toFixed(1) + '"><svg></svg></div></td>').join("")) +
  row("weather", ["part cloud", "light rain", "clear"].map((v) => '<td><img alt="' + v + '" class="weather-icon" /></td>').join("")) +
  "</tbody></table>";
test("ordinary place URL and diacritic normalization", () => {
  assert.equal(page(place)?.href, "https://www.weather-forecast.com/locations/London/forecasts/latest");
  assert.equal(page({ ...place, name: "São Paulo" })?.pathname, "/locations/Sao-Paulo/forecasts/latest");
  assert.equal(page({ latitude: 1, longitude: 2, timezone: "UTC" }), null);
});
test("UTC date, metric numbers, max/min by listed day, and optional wind", () => {
  assert.deepEqual(parse(fixture, place, moment), {
    label: "London",
    rows: [
      { date: "2026-12-18", high: 9.9, low: 8.7, windKmh: 10, condition: "part cloud" },
      { date: "2026-12-19", high: 9.1, low: 3.2, windKmh: 15, condition: "light rain" },
    ],
  });
});
test("reject wrong place or stale, malformed, oversized, invalid or incomplete tables", () => {
  assert.equal(parse(fixture, { ...place, latitude: 42 }, moment), null);
  assert.equal(parse(fixture, place, new Date("2026-12-20T12:00:00Z")), null);
  assert.equal(parse(fixture.replace("2026-12-19", "2026-12-18"), place, moment), null);
  assert.equal(parse(fixture.replace("2026-12-19", "2026-12-32"), place, moment), null);
  assert.equal(parse(fixture.replace('data-value="8.3"', ""), place, moment), null);
  assert.equal(parse(fixture.padEnd(1_500_001), place, moment), null);
});
