import { expect, test } from "vitest";
import { parseTimeanddate, timeanddatePage } from "./timeanddate.js";

const london = { name: "London", region: "England, United Kingdom", timezone: "Europe/London", latitude: 51.5, longitude: -0.1 };
const now = new Date("2026-12-31T22:00Z");
const row = (day: string, temperatures: string, wind: string, chance: string) =>
  "<tr><th>" +
  day +
  "</th><td></td><td>" +
  temperatures +
  "</td><td>Snow showers.</td><td></td><td>" +
  wind +
  "</td><td></td><td>51%</td><td>" +
  chance +
  "</td><td></td><td></td><td></td><td></td></tr>";
const fixture =
  '<h2>2 Week Extended Forecast in London, England, United Kingdom</h2><table id="wt-ext"><tbody>' +
  row("Thu<br>Dec 31", "42 / 32&nbsp;°F", "10 mph", "80%") +
  row("Fri<br>1 Jan", "2 / −4&nbsp;°C", "16 km/h", "0%") +
  "</tbody><tfoot> * Updated Thursday, December 31, 2026 2:25:13 pm London time</tfoot></table>";

test("uses the selected location, parses both unit systems and crosses New Year", () => {
  expect(timeanddatePage(london)?.href).toBe("https://www.timeanddate.com/weather/uk/london/ext");
  expect(parseTimeanddate(fixture, london, now)).toEqual({
    rows: [
      { date: "2026-12-31", high: 5.556, low: 0, windKmh: 16.093, precipitationProbability: 80, condition: "Snow showers." },
      { date: "2027-01-01", high: 2, low: -4, windKmh: 16, precipitationProbability: 0, condition: "Snow showers." },
    ],
    label: "London, England, United Kingdom",
  });
});

test("does not substitute a location, stale page, or arbitrary pin", () => {
  expect(parseTimeanddate(fixture, { ...london, region: "Wales, United Kingdom" }, now)).toBeNull();
  expect(parseTimeanddate(fixture, london, new Date("2027-02-01T00:00Z"))).toBeNull();
  expect(timeanddatePage({ timezone: "Europe/London", latitude: 51.5, longitude: -0.1 })).toBeNull();
});
