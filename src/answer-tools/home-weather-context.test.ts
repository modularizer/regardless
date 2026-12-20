import { beforeEach, describe, expect, it, vi } from "vitest";
import { homeForecastContext } from "./home-weather-context.js";
import { detectedDenseFog, forecastHourlyReader, observedHourly } from "./forecast-periods.js";
import { getSource } from "../weather/upstream.js";

vi.mock("../weather/upstream.js", async (original) => ({
  ...(await original<typeof import("../weather/upstream.js")>()),
  getSource: vi.fn(),
}));
const now = new Date("2026-12-17T16:00:00Z");
const coast = { latitude: 44.625, longitude: -124.07, timezone: "America/Los_Angeles" };
const reply = (value: unknown) => ({ body: JSON.stringify(value), retrievedAt: now.toISOString(), expires: 0 });
beforeEach(() => vi.resetAllMocks());

describe("Supplementary home forecast graphs", () => {
  it("keeps CAMS quality in local hours and does not invent missing samples", async () => {
    vi.mocked(getSource).mockResolvedValue(reply({ hourly: { time: ["2026-12-17T07:00", "2026-12-17T08:00", "2026-12-17T09:00"], us_aqi: [9, 103, null] } }));
    const result = await homeForecastContext({ ...coast, kind: "air" }, now);
    expect(result).toMatchObject({ source: "CAMS via Open-Meteo", dates: { "2026-12-17": expect.any(Array) } });
    expect(result.dates?.["2026-12-17"]?.slice(0, 2)).toEqual([[103, null, null], [null, null, null]]);
  });
  it("does not call an offshore value inland water weather", async () => {
    vi.mocked(getSource).mockResolvedValue(reply({
      latitude: 44.62, longitude: -124.12, utc_offset_seconds: 0,
      hourly_units: { wave_height: "m", sea_surface_temperature: "°C" },
      hourly: { time: ["2026-12-17T08:00"], wave_height: [2.1], sea_surface_temperature: [11.2] },
    }));
    const local = await homeForecastContext({ ...coast, kind: "marine" }, now);
    expect(local.dates?.["2026-12-17"]?.[0]).toEqual([null, 11.2, 2.1]);
    const inland = await homeForecastContext({ ...coast, longitude: -121.3, kind: "marine" }, now);
    expect(inland.dates).toEqual({});
  });
  it("requires fog evidence before low forecast visibility is called dense fog", () => {
    const time = ["2026-12-17T08:00", "2026-12-17T09:00"];
    const graph = forecastHourlyReader({ time, weather_code: [63, 45], visibility: [200, 250] })(time);
    expect(graph?.map((hour) => hour[4])).toEqual([undefined, .25]);
    expect(detectedDenseFog(graph)).toBe(true);
  });
  it("leaves unrecorded hours blank and never turns station precipitation into rain or snowfall", () => {
    const observed = observedHourly("2026-12-17", coast.timezone, +now,
      [{ time: "2026-12-17T07:56:00Z", value: 3 }, { time: "2026-12-17T20:00:00Z", value: 5 }],
      [{ time: "2026-12-17T08:02:00Z", value: 12 }],
      [{ time: "2026-12-17T08:58:00Z", value: 2.54 }],
      [{ time: "2026-12-17T08:05:00Z", fog: true, visibilityKm: .3 }]);
    expect(observed?.[0]?.slice(0, 5)).toEqual([3, null, null, 12, .3]);
    expect(observed?.[0]?.[8]).toBe(2.54);
    expect(observed?.[12]).toEqual([null, null, null, null]);
  });
});
