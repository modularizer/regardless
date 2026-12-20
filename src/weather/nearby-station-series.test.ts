import { expect, it } from "vitest";
import { nearbyStationSeries } from "./nearby-station-series.js";

it("keeps station provenance and chooses the requested measured metric, not a substitute", async () => {
  const read = async () => ({
    station: { id: "KDEN", name: "Denver", latitude: 40, longitude: -105, distanceKm: 2 },
    source: "Denver (KDEN) · 2 km away",
    retrievedAt: "2026-12-18T05:00:00Z",
    temperatures: [{ time: "2026-12-18T04:00:00Z", value: 7 }],
    winds: [{ time: "2026-12-18T04:00:00Z", value: 22 }],
    precipitation: [
      { time: "2026-12-18T04:00:00Z", value: 0 },
      { time: "2026-12-18T10:00:00Z", value: 3 },
    ],
    visibility: [],
  });
  const query = { latitude: 40, longitude: -105, timezone: "America/Denver", date: "2026-12-17" };
  const now = new Date("2026-12-18T12:00:00Z");
  const result = await nearbyStationSeries({ ...query, metric: "precipitation" }, now, read);
  expect(result).toMatchObject({
    kind: "station",
    label: "Denver (KDEN) · 2 km away",
    issuedAt: null,
    retrievedAt: "2026-12-18T05:00:00Z",
    points: [{ time: "2026-12-18T04:00:00Z", value: 0 }],
  });
  expect((await nearbyStationSeries({ ...query, metric: "wind_speed_10m" }, now, read))?.points[0]?.value).toBe(22);
  expect(await nearbyStationSeries({ ...query, metric: "temperature_2m", date: "2024-01-01" }, now, read)).toBeNull();
});
