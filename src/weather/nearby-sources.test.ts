import { expect, test, vi } from "vitest";
import { nearbyStations, nearbyWeatherSources } from "./nearby-sources.js";

const feature = (id: string, lon: number, lat: number) => ({
  geometry: { type: "Point", coordinates: [lon, lat] },
  properties: { stationIdentifier: id, name: id + " name" },
});
test("sorts, deduplicates and limits stations to a local radius", () => {
  const result = nearbyStations(
    {
      features: [
        feature("KRDM", -121.15, 44.25),
        feature("KBDN", -121.2, 44.08),
        feature("KBDN", -121.2, 44.08),
        feature("KDEN", -104.67, 39.86),
        feature("../x", -121.2, 44.08),
      ],
    },
    44.06,
    -121.32,
  );
  expect(result.map((s) => s.id)).toEqual(["KBDN", "KRDM"]);
  expect(result[0]?.distanceKm).toBeLessThan(15);
});
test("uses the NWS catalog, but never follows an arbitrary server-supplied URL", async () => {
  const url = "https://api.weather.gov/gridpoints/PDT/54,22/stations";
  const read = vi
    .fn()
    .mockResolvedValueOnce({
      body: JSON.stringify({
        properties: {
          forecastHourly: "https://api.weather.gov/gridpoints/PDT/54,22/forecast/hourly",
          observationStations: url,
          relativeLocation: { properties: { city: "Bend", state: "OR" } },
        },
      }),
    })
    .mockResolvedValueOnce({ body: JSON.stringify({ features: [feature("KBDN", -121.2, 44.08)] }) });
  const result = await nearbyWeatherSources(44.06234, -121.32124, read);
  expect(read.mock.calls.map(([target]) => target.href)).toEqual(["https://api.weather.gov/points/44.06,-121.32", url]);
  expect(result.forecast).toEqual(["Open-Meteo models", "Weather.gov"]);
  expect(result.locality).toBe("Bend, OR");
  expect(result.stations[0]?.id).toBe("KBDN");
  const bad = vi.fn().mockResolvedValue({ body: JSON.stringify({ properties: { observationStations: "https://example.test/internal" } }) });
  expect((await nearbyWeatherSources(44, -121, bad)).stationStatus).toBe("unavailable");
  expect(bad).toHaveBeenCalledTimes(1);
});
