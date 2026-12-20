import { describe, expect, it, vi } from "vitest";
import { alertView, environmentView, quakeView, stormView, surfaceView } from "./live-views.js";
import type { EnvironmentReplay } from "./live-views.js";

const query = { latitude: 37.61, longitude: -123, date: "2024-01-01", timezone: "UTC" };

describe("shared environmental views", () => {
  it("uses captured quake data for archived reads without requesting a provider", async () => {
    const read: EnvironmentReplay = vi.fn(async (q, id) => ({
      id, retrievedAt: "2024-01-01T01:00:00.000Z", first: q.date, last: q.date,
      body: JSON.stringify({ type: "FeatureCollection", features: [{
        type: "Feature", id: "coastal-report", properties: { type: "earthquake", time: Date.parse("2024-01-01T00:00:00Z"), mag: 2 },
        geometry: { type: "Point", coordinates: [-123, 37.61, 0] },
      }] }),
    }));
    expect(await quakeView(query, read)).toMatchObject({ recorded: true, source: "USGS Earthquake Catalog",
      points: [{ id: "coastal-report", magnitude: 2, depthKm: 0 }] });
    expect(read).toHaveBeenCalledWith(query, "usgs-earthquakes");
  });

  it("preserves null data and independently reported source failures", async () => {
    const read: EnvironmentReplay = async (_, source) => {
      if (source === "station-fog" || source === "noaa-hail-reports" || source === "weather-alerts") throw new Error("source denied");
      return null;
    };
    expect(await alertView(query, read)).toMatchObject({ recorded: true, alerts: [], errors: ["Weather-warning archive unavailable."] });
    expect(await environmentView(query, read)).toMatchObject({ recorded: true, air: null, fires: null });
    expect(await surfaceView(query, read)).toMatchObject({ recorded: true, fog: null, river: null, errors: ["Station visibility unavailable."] });
    expect(await stormView(query, read)).toMatchObject({ recorded: true, hail: null, local: [], errors: ["Hail reports unavailable."] });
  });
});
