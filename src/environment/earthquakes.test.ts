import { afterEach, describe, expect, it, vi } from "vitest";
import { captureEarthquakes, earthquakePoints } from "./earthquakes.js";

const q = { latitude: 37.77, longitude: -122.42, date: "2026-03-08", timezone: "America/Los_Angeles" };
function event(id: string, patch: Record<string, unknown> = {}, coordinates: unknown[] = [-122.43, 37.78, 4.5]) {
  return {
    id,
    type: "Feature",
    properties: { time: Date.parse("2026-03-08T12:00:00Z"), type: "earthquake", mag: 2, place: "near San Francisco", ...patch },
    geometry: { type: "Point", coordinates },
  };
}
const body = (...features: unknown[]) => JSON.stringify({ type: "FeatureCollection", features });

describe("USGS earthquake history", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("filters distant, non-earthquake, sub-threshold and outside-local-day records", () => {
    const normalized = earthquakePoints(
      body(
        event("okay"),
        event("outside-day", { time: Date.parse("2026-03-08T02:00:00Z") }),
        event("distant", {}, [-120.0, 37.78, 4.5]),
        event("quarry", { type: "quarry blast" }),
        event("small", { mag: 0.8 }),
        event("missing", { time: Date.parse("2026-03-08T09:00:00Z"), mag: null }, [-122.43, 37.78]),
      ),
      q,
    );
    expect(normalized).toEqual({
      source: "USGS Earthquake Catalog",
      points: [
        {
          id: "missing",
          time: "2026-03-08T09:00:00.000Z",
          longitude: -122.43,
          latitude: 37.78,
          magnitude: null,
          depthKm: null,
          details: "near San Francisco",
        },
        {
          id: "okay",
          time: "2026-03-08T12:00:00.000Z",
          longitude: -122.43,
          latitude: 37.78,
          magnitude: 2,
          depthKm: 4.5,
          details: "near San Francisco",
        },
      ],
    });
  });
  it("preserves the raw feed including empty results and reports bounded query constraints", async () => {
    const raw = body();
    const fetchMock = vi.fn(async (_url: URL) => new Response(raw));
    vi.stubGlobal("fetch", fetchMock);
    expect(await captureEarthquakes(q)).toMatchObject({ id: "usgs-earthquakes", body: raw, first: q.date, last: q.date });
    const url = fetchMock.mock.calls[0]?.[0];
    expect(url?.hostname).toBe("earthquake.usgs.gov");
    expect(url?.searchParams.get("maxradiuskm")).toBe("150");
    expect(url?.searchParams.get("minmagnitude")).toBe("1");
    expect(url?.searchParams.get("eventtype")).toBe("earthquake");
    expect(url?.searchParams.get("starttime")).toBe("2026-03-07T10:00:00Z");
    expect(url?.searchParams.get("endtime")).toBe("2026-03-09T12:00:00Z");
    expect(earthquakePoints(raw, q).points).toEqual([]);
  });
  it("skips future requests and rejects malformed feeds", async () => {
    const fetchMock = vi.fn(async (_url: URL) => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await captureEarthquakes({ ...q, date: "2099-03-08" })).toBeNull();
    await expect(captureEarthquakes({ ...q, latitude: 36.77 })).rejects.toThrow("Unexpected USGS");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// Provider parsing uses HTTP fixtures; PostgreSQL storage has its own integration tests.
vi.mock("../weather/provider-archive.js", () => ({
  providerDatabase: () => ({}),
  getArchivedProviderResponse: () => Promise.resolve(null),
  saveProviderResponse: (_db: unknown, _url: URL, payload: unknown) => Promise.resolve(payload),
}));
