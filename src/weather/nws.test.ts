import { expect, it, vi } from "vitest";
import { nwsSeries, parseNws, readNws } from "./nws.js";

const body = JSON.stringify({
  properties: {
    updateTime: "2026-12-16T09:31:11-08:00",
    generatedAt: "2026-12-16T09:49:00-08:00",
    periods: [
      {
        startTime: "2026-12-16T10:00:00-08:00",
        temperature: 50,
        temperatureUnit: "F",
        windSpeed: "8 mph",
        windDirection: "NW",
        isDaytime: true,
        probabilityOfPrecipitation: { value: 40 },
      },
      { startTime: "2026-12-16T11:00:00-08:00", temperature: null, windSpeed: "5 to 10 mph", probabilityOfPrecipitation: { value: null } },
    ],
  },
});
it("keeps published/update and retrieval times apart, with real units and explicit missing amount", () => {
  const r = nwsSeries(
    body,
    "2026-12-16T18:30:00Z",
    { date: "2026-12-16", timezone: "America/Los_Angeles", metric: "temperature_2m" },
    true,
  );
  expect(r.issuedAt).toBe("2026-12-16T17:31:11.000Z");
  expect(r.points[0]).toEqual({
    time: "2026-12-16T18:00:00.000Z",
    value: 10,
    weather: { daylight: "day", windKmh: 12.874752, windFromDegrees: 315, precipitationProbability: 40 },
  });
  expect(parseNws(body, "wind_speed_10m").points[1]?.value).toBeNull();
  expect(parseNws(body, "precipitation").points.map((p) => p.value)).toEqual([null, null]);
});
it("queries the documented route and rejects arbitrary upstream links", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ properties: { forecastHourly: "https://api.weather.gov/gridpoints/PDT/54,22/forecast/hourly" } })),
    )
    .mockResolvedValueOnce(new Response(body))
    .mockResolvedValueOnce(new Response(JSON.stringify({ properties: { forecastHourly: "https://other.example/a" } })));
  vi.stubGlobal("fetch", fetcher);
  try {
    await expect(readNws({ latitude: 44.0582, longitude: -121.3153 })).resolves.toMatchObject({ body });
    await expect(readNws({ latitude: 44.0583, longitude: -121.3153 })).rejects.toThrow("supported hourly");
    expect(fetcher.mock.calls.map(([url]) => url.href)).toEqual([
      "https://api.weather.gov/points/44.0582,-121.3153",
      "https://api.weather.gov/gridpoints/PDT/54,22/forecast/hourly",
      "https://api.weather.gov/points/44.0583,-121.3153",
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("leaves unknown units, winds and times out instead of guessing", () => {
  const period = { startTime: "2026-12-16T10:00:00-08:00", temperature: 5, temperatureUnit: "C", windDirection: "VRB", isDaytime: false };
  const periods = [
    period,
    { ...period, temperatureUnit: "K", windSpeed: 5, probabilityOfPrecipitation: { value: 101 } },
    { startTime: "noon" },
  ];
  const parsed = parseNws(JSON.stringify({ properties: { periods, updateTime: "2026-12-16T10:00:00" } }), "temperature_2m");
  expect(parsed.issuedAt).toBeNull();
  expect(parsed.points.map((p) => [p.value, p.weather])).toEqual([
    [5, { daylight: "night" }],
    [null, { daylight: "night" }],
  ]);
  expect(parseNws(body, "wind_speed_10m").points[0]?.value).toBeCloseTo(12.87);
  expect(nwsSeries(body, "2026-12-16T18:30:00Z", { date: "2026-12-16", timezone: "UTC", metric: "temperature_2m" }).kind).toBe("forecast");
});
it("rejects a missing route and a forecast with no usable temperature", async () => {
  const route = { properties: { forecastHourly: "https://api.weather.gov/gridpoints/PDT/1,2/forecast/hourly" } };
  const replies = [{}, route, { properties: { periods: [] } }];
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json(replies.shift())));
  try {
    await expect(readNws({ latitude: 45, longitude: -120 })).rejects.toThrow("supported hourly");
    await expect(readNws({ latitude: 46, longitude: -120 })).rejects.toThrow("no valid hourly");
  } finally {
    vi.unstubAllGlobals();
  }
});

// Provider parsing uses HTTP fixtures; PostgreSQL storage has its own integration tests.
vi.mock("./provider-archive.js", () => ({
  providerDatabase: () => ({}),
  getArchivedProviderResponse: () => Promise.resolve(null),
  saveProviderResponse: (_db: unknown, _url: URL, payload: unknown) => Promise.resolve(payload),
}));
