import { expect, it } from "vitest";
import { weeklyForecastEvolutionWith, type WeeklyPayload, type WeeklyReaders } from "./weekly-forecast-domain.js";

const now = new Date("2026-01-08T12:00:00Z");
const place = { latitude: 44, longitude: -121, timezone: "UTC" };
const vintage = (temp: number, id: string): WeeklyPayload => ({
  family: "open-meteo", captureId: id, retrievedAt: "2026-01-08T10:00:00.000Z",
  body: JSON.stringify({ hourly: {
    time: Array.from({ length: 24 }, (_, i) => "2026-01-08T" + String(i).padStart(2, "0") + ":00"),
    temperature_2m_gfs_seamless: Array(24).fill(temp),
  } }),
});
const earlier = vintage(2, "older");
const latest = vintage(4, "latest");
const readers = (archive: WeeklyPayload[], stale: boolean): WeeklyReaders => ({
  liveNws: async () => null,
  liveModel: async () => ({ ...latest, captureId: null, liveReceiptId: "latest", stale }),
  saved: async () => ({ snapshots: archive, unreadable: 0 }),
});

it("does not present the current committed receipt twice or accept future archive evidence", async () => {
  const future = { ...vintage(100, "future"), retrievedAt: "2026-01-08T13:00:00.000Z" };
  const reply = await weeklyForecastEvolutionWith(place, now, readers([earlier, latest, future], false));
  expect(reply.sources[0]?.history.map(v => v.captureId)).toEqual(["older"]);
  expect(reply.sources[0]?.comparisonByDay["2026-01-08"]?.forecasts.map(v => v.value)).toEqual([2, 4]);
});
it("displays an offline fallback only as stored history", async () => {
  const reply = await weeklyForecastEvolutionWith(place, now, readers([latest], true));
  expect(reply.sources[0]?.current).toBeNull();
  expect(reply.sources[0]?.history[0]).toMatchObject({ captureId: "latest", mode: "saved", issuedAt: null });
  expect(reply.notices).toContain("Open-Meteo could not be refreshed. Any saved forecasts are shown as earlier captures, not as a live feed.");
});
