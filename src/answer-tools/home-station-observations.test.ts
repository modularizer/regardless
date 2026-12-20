import { describe, expect, it } from "vitest";
import { homeStationObservations, parseLocalStationObservations } from "./home-station-observations.js";

const point = (station: string, value: number) => ({
  properties: {
    station: "https://api.weather.gov/stations/" + station,
    timestamp: "2026-12-17T18:00:00Z",
    temperature: { unitCode: "wmoUnit:degC", value },
    rawMessage: station + " 171800Z 00000KT 1/4SM FG",
    visibility: { unitCode: "wmoUnit:m", value: 400 },
    windSpeed: { unitCode: "wmoUnit:km_h-1", value: 5 },
    precipitationLastHour: { unitCode: "wmoUnit:m", value: 0.001 },
  },
});
describe("nearest verified station observations", () => {
  it("uses only the selected station's observation and converts units", () => {
    const response = JSON.stringify({ features: [point("KRDM", 40), point("KDEN", 3)] });
    const result = parseLocalStationObservations(response, "KDEN", Date.parse("2026-12-17"), Date.parse("2026-12-18"));
    expect(result.temperatures.map((p) => p.value)).toEqual([3]);
    expect(result.precipitation.map((p) => p.value)).toEqual([1]);
    expect(result.visibility.map((p) => [p.fog, p.visibilityKm])).toEqual([[true, 0.4]]);
  });
  it("queries for the coordinates and never uses a remote station", async () => {
    const calls: string[] = [];
    const result = await homeStationObservations(
      { latitude: 39.86, longitude: -104.67, timezone: "America/Denver" },
      "2026-12-17",
      "2026-12-17",
      new Date("2026-12-18T00:01:00Z"),
      {
        async discover(lat, lon) {
          expect([lat, lon]).toEqual([39.86, -104.67]);
          return {
            forecast: [],
            locality: "Denver",
            stationStatus: "found",
            stations: [
              { id: "KRDM", name: "Redmond", latitude: 44.25, longitude: -121.15, distanceKm: 1440 },
              { id: "KDEN", name: "Denver", latitude: 39.86, longitude: -104.67, distanceKm: 2 },
            ],
          };
        },
        async read(url) {
          calls.push(url.pathname);
          return { body: JSON.stringify({ features: [point("KDEN", 3)] }), retrievedAt: "2026-12-18T00:00:00Z", expires: 0 };
        },
      },
    );
    expect(calls).toEqual(["/stations/KDEN/observations"]);
    expect(result?.source).toBe("Denver (KDEN) · 2 km away");
  });
});
