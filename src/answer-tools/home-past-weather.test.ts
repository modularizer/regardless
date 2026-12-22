import { beforeEach, describe, expect, it, vi } from "vitest";
import { homePastWeather } from "./home-weather.js";
import { getSource } from "../weather/upstream.js";
import { homeStationObservations } from "./home-station-observations.js";

vi.mock("../weather/upstream.js", async (original) => ({
  ...(await original<typeof import("../weather/upstream.js")>()),
  getSource: vi.fn(),
}));
vi.mock("./home-station-observations.js", () => ({ homeStationObservations: vi.fn() }));

const place = { latitude: 47.45, longitude: -122.31, timezone: "America/Los_Angeles" };
const report = {
  station: { id: "KSEA", name: "Seattle airport", latitude: 47.45, longitude: -122.31, distanceKm: 0 },
  source: "Seattle airport (KSEA) · 0 km away",
  retrievedAt: "2026-12-17T04:00:00Z",
  winds: [],
  precipitation: [],
  visibility: [],
};
const now = new Date("2026-12-17T04:00:00Z");
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(homeStationObservations).mockResolvedValue(null);
});

describe("Home weather strip history", () => {
  it("rejects today and caps the number of dates in the location's timezone", async () => {
    await expect(homePastWeather({ ...place, end: "2026-12-16" }, now)).rejects.toThrow("eight past days");
    await expect(homePastWeather({ ...place, count: 9 }, now)).rejects.toThrow("eight past days");
    expect(getSource).not.toHaveBeenCalled();
  });

  it("keeps observed extrema, estimates and unavailable days separate", async () => {
    vi.mocked(homeStationObservations).mockResolvedValue({
      ...report,
      temperatures: Array.from({ length: 22 }, (_, hour) => ({
        time: new Date(Date.parse("2026-12-15T08:00:00Z") + 3_600_000 * hour).toISOString(),
        value: hour - 9,
      })),
    });
    vi.mocked(getSource).mockResolvedValue({
      expires: 0,
      retrievedAt: now.toISOString(),
      body: JSON.stringify({
        daily: { time: ["2026-12-14", "2026-12-15"], temperature_2m_max: [0, 99], temperature_2m_min: [-4, 98], weather_code: [73, 0] },
      }),
    });
    const actual = await homePastWeather({ ...place, count: 3 }, now);
    expect(actual.days).toMatchObject([
      { date: "2026-12-13", high: null, low: null, kind: "missing" },
      { date: "2026-12-14", high: 0, low: -4, kind: "estimate", source: "ERA5 historical estimate" },
      { date: "2026-12-15", high: 12, low: -9, kind: "station", source: report.source },
    ]);
  });
});

it("restores recent estimates when ERA5 returns empty templates, without calling them measurements", async () => {
  vi.mocked(getSource).mockImplementation(async (url) => ({
    expires: 0,
    retrievedAt: now.toISOString(),
    body: JSON.stringify({
      daily: {
        time: ["2026-12-15"],
        temperature_2m_max: [url.hostname === "api.open-meteo.com" ? 4 : null],
        temperature_2m_min: [url.hostname === "api.open-meteo.com" ? -2 : null],
        weather_code: [null],
      },
    }),
  }));
  expect((await homePastWeather(place, now)).days[0]).toMatchObject({
    high: 4,
    low: -2,
    kind: "estimate",
    source: "Open-Meteo recent estimate",
  });
});

it("uses measured temperatures when model feeds fail", async () => {
  vi.mocked(homeStationObservations).mockResolvedValue({
    ...report,
    temperatures: Array.from({ length: 20 }, (_, i) => ({
      time: new Date(Date.parse("2026-12-15T08:00:00Z") + i * 3_600_000).toISOString(),
      value: i / 2,
    })),
  });
  vi.mocked(getSource).mockRejectedValue(new Error("Model feed unavailable"));
  expect((await homePastWeather(place, now)).days[0]).toMatchObject({
    kind: "station",
    high: 9.5,
    low: 0,
    source: report.source,
  });
});


it("returns the exact newest timestamped station temperature even between hourly slots", async () => {
  vi.mocked(homeStationObservations).mockResolvedValue({
    ...report,
    temperatures: [
      { time: "2026-12-17T03:00:00Z", value: 2 },
      { time: "2026-12-17T03:32:00Z", value: 6.5 },
    ],
  });
  vi.mocked(getSource).mockRejectedValue(new Error("No model report"));
  const result = await homePastWeather({ ...place, end: "2026-12-16", observationSource: "station", todayObserved: "1" }, now);
  expect(result.days[0]).toMatchObject({
    kind: "station", source: report.source, temperature: 6.5, observedAt: "2026-12-17T03:32:00Z",
  });
});
