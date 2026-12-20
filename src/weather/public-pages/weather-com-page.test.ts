import { describe, expect, it } from "vitest";
import { parseWeatherComPage, weatherComPage } from "./weather-com-page.js";

const place = {
  name: "Fixture City",
  region: "Oregon, United States",
  latitude: 44.2,
  longitude: -121.5,
  timezone: "America/Los_Angeles",
};
const now = new Date("2026-12-31T16:00:00Z");
const prefix = "/us/oregon/city/fixture-city/hourbyhour/day-";
const item = (i: number, label: string) => `<a href="${prefix}${i}"><div>
  <h3>${label}</h3><div><span data-testid="TemperatureValue">23°</span><span data-testid="TemperatureValue">41°</span></div>
  <div>Rain</div><div><span data-testid="PercentageValue">65%</span><span data-testid="Wind">10 mph</span></div>
</div></a>`;
const html =
  "<!doctype html><html><h1>Fixture City Daily Forecast</h1><h2>Fixture City, Oregon</h2>" +
  item(1, "Thu 31") +
  item(2, "Fri 1") +
  "</html>";

describe(" Weather.com published daily page", () => {
  it("uses normal city/state/country context and parses local dates across New Year", () => {
    expect(weatherComPage(place)?.href).toBe("https://weather.com/us/oregon/city/fixture-city/tenday");
    const result = parseWeatherComPage(html, place, now);
    expect(result?.rows.map((row) => row.date)).toEqual(["2026-12-31", "2027-01-01"]);
    expect(result?.rows[0]).toMatchObject({ high: 5, low: -5, precipitationProbability: 65, condition: "Rain" });
    expect(result?.rows[0]?.windKmh).toBeCloseTo(16.09344);
  });
  it("rejects a different city or page without verified units", () => {
    expect(parseWeatherComPage(html.replace("Fixture City Daily", "Other City Daily"), place, now)).toBeNull();
    expect(parseWeatherComPage(html.replaceAll("10 mph", "10 km/h"), place, now)).toBeNull();
  });
});
