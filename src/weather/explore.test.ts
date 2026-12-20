/** Local test coverage for source normalization, honest gaps, and failure isolation. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreDay, extendedLead } from "./explore.js";
import { dateInZone, sameDay, validDay } from "./model.js";
import { nearbyStationSeries } from "./nearby-station-series.js";
import { parseHourly, parseStation } from "./providers.js";

vi.mock("./nearby-station-series.js", () => ({ nearbyStationSeries: vi.fn(async () => null) }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(nearbyStationSeries).mockReset();
  vi.mocked(nearbyStationSeries).mockResolvedValue(null);
});
describe("valid times and station data", () => {
  it("does not invent missing values or accept malformed timestamps", () => {
    expect(parseHourly({ time: ["2025-03-02T12:00", "2025-03-02T13:00", "bogus"], a: [0, null, 5] }, "a")).toEqual([
      { time: "2025-03-02T12:00:00.000Z", value: 0 },
      { time: "2025-03-02T13:00:00.000Z", value: null },
    ]);
    expect(parseHourly({ time: ["2025-03-02T12:00"] }, "a")).toEqual([]);
    expect(validDay("2025-02-29")).toBe(false);
    expect(validDay("2024-02-29")).toBe(true);
  });
  it("keeps both copies of the fall clock change and filters the UTC boundary", () => {
    const times = ["2025-11-02T06:00", "2025-11-02T08:00", "2025-11-02T09:00", "2025-11-03T07:00", "2025-11-03T08:00"];
    const points = parseHourly({ time: times, a: [0, 1, 2, 3, 4] }, "a");
    expect(sameDay(points, "2025-11-02", "America/Los_Angeles").map((x) => x.value)).toEqual([1, 2, 3]);
    expect(dateInZone("2025-11-03T05:00:00Z", "America/Los_Angeles")).toBe("2025-11-02");
  });
  it("keeps actual station time and picks closest report to each hour", () => {
    const body = "station,valid,tmpc,sknt,p01i\nRDM,2025-04-01 00:46,6,10,T\nRDM,2025-04-01 00:56,7,12,T\nRDM,2025-04-01 01:56,M,M,0.00\n";
    expect(parseStation(body, "temperature_2m", "RDM")).toEqual([{ time: "2025-04-01T00:56:00.000Z", value: 7 }]);
    expect(parseStation(body, "precipitation", "RDM")).toEqual([{ time: "2025-04-01T01:56:00.000Z", value: 0 }]);
    expect(parseStation(body, "wind_speed_10m", "RDM")[0]?.value).toBeCloseTo(22.224);
    expect(() => parseStation("unexpected", "temperature_2m", "RDM")).toThrow("Unexpected");
  });
});

describe("forecast explorer with isolated source responses", () => {
  const query = { latitude: 31, longitude: 25, timezone: "UTC", date: "2025-02-01", metric: "temperature_2m" };
  it("keeps archived data if its reference fails; leaves exact issuance unknown", async () => {
    const fetch = vi.fn(async (url: URL) => {
      if (url.hostname !== "previous-runs-api.open-meteo.com") return new Response("", { status: 503 });
      return Response.json({
        hourly: {
          time: ["2025-02-01T00:00"],
          temperature_2m_previous_day1_gfs_seamless: [14],
        },
      });
    });
    vi.stubGlobal("fetch", fetch);
    const day = await exploreDay(query);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(day.series).toMatchObject([{ id: "gfs_seamless", kind: "archived-lead", leadDays: 1, issuedAt: null, points: [{ value: 14 }] }]);
    expect(day.notices.join(" ")).toMatch(/ERA5/);
  });
  it("does not contact upstream for invalid requests", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(exploreDay({ ...query, timezone: "not-a-timezone" })).rejects.toThrow("timezone");
    await expect(exploreDay({ ...query, date: "2025-02-31" })).rejects.toThrow("valid coordinates");
    await expect(exploreDay({ ...query, latitude: 999 })).rejects.toThrow("valid coordinates");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("extended forecast history", () => {
  it("uses the archived cycle at or before the requested offset and keeps missing leads missing", async () => {
    const target = "2026-07-15T19:00:00.000Z";
    const fetch = vi.fn(async (url: URL) => {
      const day = url.searchParams.get("run");
      if (day === "2026-07-06T18:00") return new Response("", { status: 404 });
      return Response.json({ hourly: { time: [target], temperature_2m_gfs_global: [30] } });
    });
    vi.stubGlobal("fetch", fetch);
    const result = await extendedLead({
      latitude: 44.06,
      longitude: -121.31,
      timezone: "America/Los_Angeles",
      metric: "temperature_2m",
      target,
    });
    expect(fetch.mock.calls.map(([url]) => url.searchParams.get("run"))).toEqual([
      "2026-07-07T18:00",
      "2026-07-06T18:00",
      "2026-07-05T18:00",
    ]);
    expect(result.series.map((s) => [s.id, s.leadDays, s.points[0]?.value])).toEqual([
      ["gfs_seamless-global", 8, 30],
      ["gfs_seamless-global", 10, 30],
    ]);
    expect(result.unavailable).toEqual([9]);
  });
});

describe("source selection by date", () => {
  const base = { latitude: 44.0582, longitude: -121.3153, timezone: "UTC", metric: "temperature_2m" };
  const contact = (reply: (url: URL) => Response) => {
    const fetcher = vi.fn((url: URL) => Promise.resolve(reply(url)));
    vi.stubGlobal("fetch", fetcher);
    return () => fetcher.mock.calls.map(([url]) => url.hostname).sort();
  };
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-10T12:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  it("asks live providers for today, and Weather.gov only for metrics it publishes", async () => {
    const down = () => new Response("", { status: 503 });
    let hosts = contact(down);
    const day = await exploreDay({ ...base, date: "2026-03-10" });
    expect(hosts()).toEqual(["api.met.no", "api.open-meteo.com", "api.weather.gov"]);
    expect(day.series).toEqual([]);
    expect(day.notices).toHaveLength(3);
    hosts = contact(down);
    await exploreDay({ ...base, date: "2026-03-10", metric: "precipitation" });
    expect(hosts()).toEqual(["api.met.no", "api.open-meteo.com"]);
  });
  it("waits for ERA5 to be published and does not ask for a reference when the station answered", async () => {
    const place = { latitude: 47.45, longitude: -122.31 };
    vi.mocked(nearbyStationSeries).mockResolvedValue({
      id: "weather-gov-station-ksea",
      kind: "station",
      label: "Seattle airport (KSEA)",
      leadDays: null,
      issuedAt: null,
      retrievedAt: "2026-03-10T10:00:00Z",
      provider: "National Weather Service",
      points: [{ time: "2026-03-08T00:56:00Z", value: 6 }],
    });
    const hosts = contact(() => Response.json({ hourly: {} }));
    const day = await exploreDay({ ...base, ...place, date: "2026-03-08" });
    expect(nearbyStationSeries).toHaveBeenCalledWith(expect.objectContaining(place));
    expect(hosts()).toEqual(["previous-runs-api.open-meteo.com"]);
    expect(day).toMatchObject({ unit: "°C", notices: [], series: [{ id: "weather-gov-station-ksea" }] });
  });
  it("reports an exact run, says when it has no output, and refuses unsupported ones", async () => {
    const at = { ...base, latitude: 10, date: "2026-03-01" };
    contact((url) =>
      url.hostname.startsWith("single-runs")
        ? Response.json({ hourly: { time: ["2026-03-01T00:00"], temperature_2m_gfs_global: [3] } })
        : Response.json({ hourly: {} }),
    );
    const day = await exploreDay({ ...at, run: "2026-02-28T06:00" });
    expect(day.runAt).toBe("2026-02-28T06:00:00.000Z");
    expect(day.series.map((s) => s.kind)).toEqual(["archived-run"]);
    contact(() => Response.json({ hourly: {} }));
    expect((await exploreDay({ ...at, run: "2026-02-28T12:00" })).notices.join(" ")).toContain("No model output covers");
    for (const run of ["nonsense", "2026-02-28T07:00", "2026-02-20T06:00", "2026-03-03T06:00"])
      await expect(exploreDay({ ...at, run })).rejects.toThrow("supported UTC initialization");
    await expect(exploreDay({ ...at, date: "2024-03-13", run: "2024-03-13T06:00" })).rejects.toThrow("supported UTC");
    await expect(exploreDay({ ...at, date: "2026-03-10", run: "2026-03-10T06:00" })).rejects.toThrow("supported UTC");
  });
  it("refuses dates outside the archive and unknown metrics before contacting anyone", async () => {
    const hosts = contact(() => new Response(""));
    for (const date of ["2023-12-31", "2026-03-15"]) await expect(exploreDay({ ...base, date })).rejects.toThrow("from 2024");
    const day = { ...base, date: "2026-03-10" };
    for (const bad of [{ metric: "humidity" }, { timezone: "x".repeat(65) }, { latitude: NaN }, { longitude: NaN }, { longitude: 181 }])
      await expect(exploreDay({ ...day, ...bad })).rejects.toThrow("valid coordinates");
    const far = { ...base, target: "2026-03-12T00:00" };
    for (const bad of [
      { target: "soon" },
      { metric: "humidity" },
      { latitude: NaN },
      { longitude: NaN },
      { latitude: 91 },
      { longitude: 181 },
      { timezone: "x".repeat(65) },
    ])
      await expect(extendedLead({ ...far, ...bad })).rejects.toThrow("Invalid forecast target");
    for (const target of ["2024-03-01T00:00", "2026-04-01T00:00"])
      expect(await extendedLead({ ...base, target })).toEqual({ series: [], unavailable: [] });
    expect(hosts()).toEqual([]);
  });
});

// Provider parsing uses HTTP fixtures; PostgreSQL storage has its own integration tests.
vi.mock("./provider-archive.js", () => ({
  providerDatabase: () => ({}),
  getArchivedProviderResponse: () => Promise.resolve(null),
  saveProviderResponse: (_db: unknown, _url: URL, payload: unknown) => Promise.resolve(payload),
}));
