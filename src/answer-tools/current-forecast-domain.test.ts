import { expect, it } from "vitest";
import { currentForecastHistoryWith, type CurrentPayload, type CurrentReaders } from "./current-forecast-domain.js";

const now = new Date("2026-01-08T12:20:00Z");
const point = { latitude: 30, longitude: 10, timezone: "UTC" };
const captures: CurrentPayload[] = [
  {
    family: "open-meteo",
    model: "auto",
    captureId: "earlier",
    retrievedAt: "2026-01-08T11:30:00.000Z",
    body: JSON.stringify({ hourly: { time: ["2026-01-08T12:00"], temperature_2m: [6] } }),
  },
  {
    family: "open-meteo",
    model: "gfs_seamless",
    captureId: "later",
    retrievedAt: "2026-01-08T12:01:00.000Z",
    body: JSON.stringify({ hourly: { time: ["2026-01-08T12:00"], temperature_2m: [20] } }),
  },
];
const readers: CurrentReaders = {
  station: async () => null,
  saved: async () => ({ snapshots: captures, unreadable: 0 }),
  personal: async () => ({ entries: [{
    kind: "observation",
    validAt: "2026-01-08T12:10:00.000Z",
    recordedAt: "2026-01-08T12:12:00.000Z",
    measurements: { temperatureC: 9, apparentTemperatureC: 2 },
  }] }),
};

it("compares the personal observation to an earlier automatic forecast without assigning it to a model", async () => {
  const view = await currentForecastHistoryWith(point, now, readers);
  expect(view.sources.map(s => s.id)).toEqual(["open-meteo-auto"]);
  expect(view.sources[0]?.component).toMatchObject({ observed: 9, forecasts: [{ value: 6 }] });
  expect(view.current).toMatchObject({ kind: "observation", provenance: "reported", temperature: 9 });
});

it("does not fill missing feels-like forecasts with air-temperature values", async () => {
  const view = await currentForecastHistoryWith({ ...point, metric: "apparent_temperature" }, now, readers);
  expect(view.sources).toEqual([]);
  expect(view.current?.temperature).toBe(2);
});
