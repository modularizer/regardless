import { afterEach, describe, expect, it, vi } from "vitest";
import { captureLightning, lightningPoints } from "./lightning.js";

const newark = { latitude: 40.69, longitude: -74.18, date: "2025-08-13", timezone: "America/New_York" };
const feature = (coordinates: unknown[], valid: string, typetext = "LIGHTNING") => ({
  type: "Feature",
  geometry: { type: "Point", coordinates },
  properties: { typetext, valid, city: "1 NW Newark Airport", state: "NJ" },
});
const localReport = feature([-74.19, 40.7], "2025-08-14T03:25:00Z");
const collection = (...features: unknown[]) => JSON.stringify({ type: "FeatureCollection", features });
afterEach(() => vi.unstubAllGlobals());

describe("NOAA NWS lightning impact reports", () => {
  it("filters by local date, radius, and report type and deduplicates copies", () => {
    const body = collection(
      localReport,
      localReport,
      feature([-74.19, 40.7], "2025-08-14T04:05:00Z"),
      feature([-74.19, 40.7], "2025-08-14T03:20:00Z", "THUNDERSTORM WIND DAMAGE"),
      feature([-74.01, 41.29], "2025-08-14T03:21:00Z"),
      feature([-74.2, 40.71], "2025-08-14T03:20:00Z"),
      feature([null, 40.71], "2025-08-14T03:20:00Z"),
      feature([-74.18, 40.71], "2025-08-14T03:19:00"),
    );
    const series = lightningPoints(body, newark);
    expect(series.kind).toBe("impact-report");
    expect(series.source).toContain("NOAA NWS");
    expect(series.points).toEqual([
      { time: "2025-08-14T03:20:00.000Z", longitude: -74.2, latitude: 40.71, details: "1 NW Newark Airport, NJ" },
      { time: "2025-08-14T03:25:00.000Z", longitude: -74.19, latitude: 40.7, details: "1 NW Newark Airport, NJ" },
    ]);
  });
  it("does not read a malformed or capped response as a count of zero", () => {
    expect(() => lightningPoints('{"error":"no coverage"}', newark)).toThrow("Unexpected");
    expect(() => lightningPoints(collection(...Array(10_000).fill(null)), newark)).toThrow("Incomplete");
  });
  it("queries only a bounded area and interval and persists a matching report snapshot", async () => {
    const body = collection(localReport);
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(body));
    vi.stubGlobal("fetch", fetch);
    expect(await captureLightning(newark, 90)).toMatchObject({
      id: "noaa-lightning-reports",
      first: "2025-08-13",
      last: "2025-08-14",
      body,
    });
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.hostname).toBe("mesonet.agron.iastate.edu");
    expect(url.searchParams.get("sts")).toBe("2025-08-12T00:00Z");
    expect(url.searchParams.get("ets")).toBe("2025-08-16T00:00Z");
    expect(Number(url.searchParams.get("east")) - Number(url.searchParams.get("west"))).toBeLessThan(1.22);
  });
  it("does not return an observation for an empty result or ask the source for a future date", async () => {
    const fetch = vi.fn(async () => new Response(collection()));
    vi.stubGlobal("fetch", fetch);
    expect(await captureLightning({ ...newark, date: "2025-08-19" })).toBeNull();
    expect(await captureLightning({ ...newark, date: "2099-08-19" })).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

// Provider parsing uses HTTP fixtures; PostgreSQL storage has its own integration tests.
vi.mock("../weather/provider-archive.js", () => ({
  providerDatabase: () => ({}),
  getArchivedProviderResponse: () => Promise.resolve(null),
  saveProviderResponse: (_db: unknown, _url: URL, payload: unknown) => Promise.resolve(payload),
}));
