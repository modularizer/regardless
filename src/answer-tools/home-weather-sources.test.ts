import { beforeEach, describe, expect, it, vi } from "vitest";
import { homeForecast, homePastWeather, homeWeatherAnniversaries } from "./home-weather.js";
import { homeForecastHistory } from "./home-forecast-history.js";
import { getSource } from "../weather/upstream.js";
import { average, readForecastSources } from "./home-weather-sources.js";

vi.mock("../weather/upstream.js", async (original) => ({
  ...(await original<typeof import("../weather/upstream.js")>()),
  getSource: vi.fn(),
}));

const place = { latitude: 44.06, longitude: -121.32, timezone: "America/Los_Angeles" };
const now = new Date("2026-12-17T19:00:00Z");
const dto = (data: unknown) => ({ body: JSON.stringify(data), retrievedAt: now.toISOString(), expires: 0 });
beforeEach(() => vi.resetAllMocks());

describe("Home model switching", () => {
  it("requests the named provider and averages only shared temperatures", async () => {
    const values: Record<string, number> = { gfs_seamless: 2, ecmwf_ifs025: 8, icon_seamless: 14 };
    vi.mocked(getSource).mockImplementation(async (url) => {
      const model = url.searchParams.get("models")!;
      const v = values[model];
      if (v === undefined) throw new Error("Unexpected provider");
      return dto({
        current: { time: "2026-12-17T11:00", ["temperature_2m_" + model]: v, weather_code: 0 },
        daily: {
          time: ["2026-12-17", model === "gfs_seamless" ? "2026-12-18" : "2026-12-19"],
          temperature_2m_max: [v, v * 2],
          weather_code: [0, 0],
        },
      });
    });
    await expect(homeForecast({ ...place, forecastSource: "ecmwf_ifs025" }, now)).resolves.toMatchObject({ current: { temperature: 8 } });
    expect(vi.mocked(getSource).mock.calls[0]?.[0].searchParams.get("models")).toBe("ecmwf_ifs025");
    const blend = await homeForecast({ ...place, forecastSource: "blend" }, now);
    expect(blend.current.temperature).toBe(8);
    expect(blend.days).toMatchObject([{ high: 8 }, { high: null, condition: null }, { high: 22 }]);
    expect(average([0, null])).toBeNull();
  });

  it("rejects a one-model blend and preserves fixed-lead source selection", async () => {
    await expect(
      readForecastSources("blend", async (id) => {
        if (id === "gfs_seamless") return id;
        throw new Error("Model unavailable");
      }),
    ).rejects.toThrow("Model unavailable");
    vi.mocked(getSource).mockResolvedValue(dto({}));
    await homeForecastHistory({ ...place, forecastSource: "ukmo_seamless", includeActuals: "0" }, now);
    expect(vi.mocked(getSource).mock.calls[0]?.[0].searchParams.get("models")).toBe("ukmo_seamless");
  });

  it("keeps explicit station readings and estimates separate, with no fallback", async () => {
    vi.mocked(getSource).mockResolvedValue({ ...dto({}), body: "station,valid,tmpc,sknt,p01i\n" });
    const stationOnly = await homePastWeather({ ...place, observationSource: "station", end: "2026-12-16" }, now);
    expect(stationOnly.days[0]).toMatchObject({ kind: "missing", source: null });
    expect(
      vi.mocked(getSource).mock.calls.every(([url]) => url.hostname.includes("iastate.edu") || url.hostname === "api.weather.gov"),
    ).toBe(true);
    vi.mocked(getSource).mockClear();
    vi.mocked(getSource).mockResolvedValue(dto({}));
    await homePastWeather({ ...place, observationSource: "era5", end: "2026-12-16" }, now);
    expect(vi.mocked(getSource).mock.calls).toHaveLength(1);
    expect(vi.mocked(getSource).mock.calls[0]?.[0].hostname).toBe("archive-api.open-meteo.com");
    await expect(homeForecast({ ...place, forecastSource: "unsupported" }, now)).rejects.toThrow("forecast source");
  });
});

describe("Daily precipitation amounts", () => {
  it("separates rain from the snow left on the ground, with zero distinct from unknown", async () => {
    vi.mocked(getSource).mockResolvedValue(
      dto({
        daily: {
          time: ["2026-12-17", "2026-12-18", "2026-12-19"],
          precipitation_sum: [9, 9, 9],
          rain_sum: [2.54, 0, 2],
          showers_sum: [2.54, 0, null],
          snowfall_sum: [8, 8, 8],
          weather_code: [71, 71, 71],
        },
        hourly_units: { snow_depth: "m" },
        hourly: {
          time: ["2026-12-17T00:00", "2026-12-18T00:00", "2026-12-19T00:00"],
          snow_depth: [0.1, 0.1381, 0.101],
        },
      }),
    );
    const { days, hours } = await homeForecast(place, now);
    expect(hours.map((point) => point.snowDepthMm)).toEqual([100, 138.1, 101]);
    expect(days[0]?.daylight[0]?.from).toBeCloseTo(7.59 / 24, 2);
    expect(days[0]?.daylight[0]?.to).toBeCloseTo(16.46 / 24, 2);
    expect(days[0]?.moonlight[1]?.illuminationFraction).toBeCloseTo(0.562, 2);
    expect(days).toMatchObject([
      { precipitationMm: 9, rainMm: 5.08, snowfallCm: 8, snowAccumulationMm: 38.1 },
      { rainMm: 0, snowfallCm: 8, snowAccumulationMm: 0 },
      { rainMm: null, snowfallCm: 8, snowAccumulationMm: null },
    ]);
  });
});

describe("Selected-day hourly weather", () => {
  it("returns irregularly spaced hours without reducing them to six-hour steps", async () => {
    vi.mocked(getSource).mockResolvedValue(
      dto({
        hourly: { time: ["2026-12-17T03:00", "2026-12-17T07:00"], weather_code: [73, 61], temperature_2m: [-1, 5] },
      }),
    );
    const { hours } = await homeForecast(place, now);
    expect(hours).toMatchObject([
      { condition: "snow", temperature: -1 },
      { condition: "rain", temperature: 5 },
    ]);
  });

  it("only reads observation sources for the lightweight historic strip", async () => {
    vi.mocked(getSource).mockImplementation(async (url) => {
      if (url.hostname.includes("iastate.edu")) return { ...dto({}), body: "station,valid,tmpc,sknt,p01i\nRDM,2026-12-16 08:00,1,0,0\n" };
      return dto({});
    });
    const result = await homeForecastHistory({ ...place, periodDate: "2026-12-16", periodHours: 1, observationsOnly: "1" }, now);
    expect(result.forecasts).toEqual([]);
    expect("latest" in result && result.latest).toEqual([]);
    const hosts = vi.mocked(getSource).mock.calls.map(([url]) => url.hostname);
    expect(hosts.length).toBeGreaterThanOrEqual(2);
    expect(hosts.every((host) => host.includes("iastate.edu") || host === "api.weather.gov" || host === "archive-api.open-meteo.com")).toBe(
      true,
    );
  });
});

it("returns ten upcoming dates without exposing the extra snow-depth endpoint", async () => {
  const dates = Array.from({ length: 12 }, (_, i) => new Date(Date.parse("2026-12-17") + i * 86400000).toISOString().slice(0, 10));
  vi.mocked(getSource).mockResolvedValue(
    dto({ daily: { time: dates, temperature_2m_max: dates.map(() => 4), weather_code: dates.map(() => 0) } }),
  );
  const { days } = await homeForecast(place, now);
  expect(vi.mocked(getSource).mock.calls[0]?.[0].searchParams.get("forecast_days")).toBe("12");
  expect(days.at(-1)?.date).toBe("2026-12-27");
  expect(days).toHaveLength(11);
});

describe("Home annual weather grid", () => {
  it("reads only historical matched weeks while comparing an upcoming date", async () => {
    vi.mocked(getSource).mockResolvedValue(dto([
      { daily: { time: ["2025-12-19", "2025-12-21"], temperature_2m_max: [4, 8], weather_code: [71, 0] } },
      { daily: { time: ["2024-12-19"], temperature_2m_max: [0], precipitation_sum: [0] } },
    ]));
    const pack = await homeWeatherAnniversaries({ ...place, date: "2026-12-19", columns: "7" }, now);
    expect(pack).toMatchObject({
      date: "2026-12-19", columns: ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"],
      decade: { high: { value: 2, count: 2 } },
    });
    if (!("rows" in pack) || !pack.rows) throw new Error("Grid rows missing");
    expect(pack.rows).toHaveLength(11);
    expect(pack.rows[0]?.cells.slice(3, 6)).toMatchObject([
      { date: "2025-12-19", weather: { high: 4, condition: "snow" } },
      { date: "2025-12-20", weather: null },
      { date: "2025-12-21", weather: { high: 8 } },
    ]);
    expect(pack.rows[1]?.cells[3]).toMatchObject({ date: "2024-12-19", weather: { high: 0, precipitationMm: 0 } });
    const query = vi.mocked(getSource).mock.calls[0]?.[0].searchParams;
    expect(query?.get("start_date")?.split(",")).toContain("2025-12-16");
    expect(query?.get("end_date")?.split(",")).toContain("2025-12-22");
    expect(query?.get("end_date")).not.toContain("2026");
  });
  it("leaves February 29 blank in non-leap rows without shifting March", async () => {
    vi.mocked(getSource).mockResolvedValue(dto({ daily: { time: ["2023-03-01"], temperature_2m_max: [7] } }));
    const pack = await homeWeatherAnniversaries({ ...place, date: "2024-02-29", columns: "7" }, now);
    if (!("rows" in pack) || !pack.rows) throw new Error("Grid rows missing");
    expect(pack.rows[0]?.cells.slice(3, 5)).toMatchObject([
      { date: null, weather: null }, { date: "2023-03-01", weather: { high: 7 } },
    ]);
  });
});


it("reads the exact visible annual dates instead of centering a separate week", async () => {
  vi.mocked(getSource).mockResolvedValue(dto({ daily: { time: ["2025-12-20"], temperature_2m_max: [4] } }));
  const pack = await homeWeatherAnniversaries({ ...place, date: "2026-12-20", start: "2026-12-17", columns: "8" }, now);
  expect(pack).toMatchObject({
    columns: ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"],
  });
  if (!("rows" in pack) || !pack.rows) throw new Error("Grid rows missing");
  expect(pack.rows[0]?.cells[3]).toMatchObject({ date: "2025-12-20", weather: { high: 4 } });
  const query = vi.mocked(getSource).mock.calls[0]?.[0].searchParams;
  expect(query?.get("start_date")?.split(",")).toContain("2025-12-17");
  expect(query?.get("end_date")?.split(",")).toContain("2025-12-24");
  await expect(homeWeatherAnniversaries({ ...place, date: "2026-12-20", start: "2026-12-21", columns: "8" }, now))
    .rejects.toThrow("window");
});

it("requests terrain-adjusted forecasts only, preserving the station and history provenance", async () => {
  vi.mocked(getSource).mockClear();
  vi.mocked(getSource).mockResolvedValue(dto({ elevation: 1097.3, daily: { time: ["2026-12-17"], temperature_2m_max: [0] } }));
  const profile = { ...place, elevation: "1097.28" };
  const current = await homeForecast(profile, now);
  expect(current.terrainElevationM).toBe(1097.3);
  expect(vi.mocked(getSource).mock.calls[0]?.[0].searchParams.get("elevation")).toBe("1097.3");
  vi.mocked(getSource).mockClear();
  await homeForecastHistory({ ...profile, includeActuals: "0" }, now);
  expect(vi.mocked(getSource).mock.calls.some(([url]) =>
    url.hostname === "previous-runs-api.open-meteo.com" && url.searchParams.get("elevation") === "1097.3",
  )).toBe(true);
  vi.mocked(getSource).mockClear();
  await homePastWeather({ ...profile, observationSource: "era5", end: "2026-12-16" }, now);
  expect(vi.mocked(getSource).mock.calls.every(([url]) => !url.searchParams.has("elevation"))).toBe(true);
  await expect(homeForecast({ ...place, elevation: "10000" }, now)).rejects.toThrow("Ground elevation");
});
