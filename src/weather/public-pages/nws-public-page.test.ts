import { test } from "vitest";
import assert from "node:assert/strict";
import { nwsPublicPage, parseNwsPublicPage } from "./nws-public-page.js";

const place = { latitude: 47.62, longitude: -122.35, timezone: "America/Los_Angeles" };
const card = (period: string, kind: "high" | "low", temperature: number, headline: string, detail = "") =>
  `<li><div class="tombstone-container"><p class="period-name">${period}</p>
<p><img class="forecast-icon" title="${detail}"></p><p class="short-desc">${headline}</p>
<p class="temp temp-${kind}">${kind}: ${temperature} &deg;F</p></div></li>`;
const page = (cards: string, valid = "Dec 13, 2026") => `<div id="seven-day-forecast-container"><ul>${cards}</ul></div>
<b>Forecast Valid:</b><br>5pm PST ${valid}-6pm PST Dec 20, 2026`;

test("location-neutral public page and limited coarse coverage", () => {
  assert.equal(nwsPublicPage(place)?.href, "https://forecast.weather.gov/MapClick.php?lat=47.6200&lon=-122.3500&unit=0&lg=english");
  assert.equal(nwsPublicPage({ ...place, latitude: 51.5, longitude: -0.12 }), null);
  assert.equal(nwsPublicPage({ ...place, latitude: NaN }), null);
  assert.ok(nwsPublicPage({ latitude: 18.4, longitude: -66.1, timezone: "America/Puerto_Rico" }));
});

test("combines point forecast day and matching night in the location's calendar", () => {
  const html = page(
    card("This<br>Afternoon", "high", 49, "Rain Likely", "South wind 8 to 13 mph. Chance of precipitation is 70%.") +
      card(
        "Tonight",
        "low",
        47,
        "Chance Rain",
        "South wind 6 to 15 mph, with gusts as high as 22 mph. Chance of precipitation is 30%.",
      ) +
      card("Monday", "high", 50, "Mostly Cloudy") +
      card("Monday<br>Night", "low", 40, "Cloudy") +
      card("Tuesday", "high", 51, "Partly Sunny"),
  );
  assert.deepEqual(parseNwsPublicPage(html, place, new Date("2026-12-14T02:00:00Z")), {
    rows: [
      { date: "2026-12-13", high: 9.4, low: 8.3, condition: "Rain Likely", precipitationProbability: 70, windKmh: 24.1 },
      { date: "2026-12-14", high: 10, low: 4.4, condition: "Mostly Cloudy" },
      { date: "2026-12-15", high: 10.6, low: null, condition: "Partly Sunny" },
    ],
  });
});

test("does not relabel a retained page or attach an overnight fragment to today", () => {
  assert.equal(parseNwsPublicPage(page(card("This Afternoon", "high", 45, "Rain")), place, "2026-12-17T02:00:00Z"), null);
  assert.deepEqual(
    parseNwsPublicPage(
      page(
        card("Overnight", "low", 30, "Snow") + card("Monday", "high", 50, "Cloudy") + card("Monday<br>Night", "low", 40, "Clear"),
        "Dec 14, 2026",
      ),
      place,
      "2026-12-14T10:00:00Z",
    ),
    { rows: [{ date: "2026-12-14", high: 10, low: 4.4, condition: "Cloudy" }] },
  );
});

test("ignores challenge and town search pages", () => {
  assert.equal(parseNwsPublicPage("<h1>Access Denied</h1>", place, "2026-12-14T10:00:00Z"), null);
});
