import { afterEach, describe, expect, it, vi } from "vitest";
import { findAddress, findStation, resolvePoint } from "./location.js";

describe("location lookup", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("resolves an IANA timezone without moving the requested point to the forecast grid", async () => {
    const fetchMock = vi.fn(async (_url: URL) =>
      Response.json({
        latitude: 44.25,
        longitude: -121.125,
        timezone: "America/Los_Angeles",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const place = await resolvePoint(44.2541523, -121.1498399, " My pin ");
    expect(place).toEqual({ name: "My pin", region: "", latitude: 44.2541523, longitude: -121.1498399, timezone: "America/Los_Angeles" });
    expect(fetchMock.mock.calls[0]?.[0]?.searchParams.get("timezone")).toBe("auto");
    expect(fetchMock.mock.calls[0]?.[0]?.searchParams.get("latitude")).toBe("44.2541523");
  });
  it("looks up US street addresses and deduplicates identical matches", async () => {
    const match = {
      matchedAddress: "4600 SILVER HILL RD, WASHINGTON, DC, 20233",
      addressComponents: { city: "WASHINGTON", state: "DC" },
      coordinates: { x: -76.9274872423, y: 38.8460162238 },
    };
    const fetchMock = vi.fn(async (url: URL) =>
      url.hostname === "geocoding.geo.census.gov"
        ? Response.json({ result: { addressMatches: [match, match] } })
        : Response.json({ timezone: "America/New_York" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await findAddress("4600 Silver Hill Rd, Washington, DC")).toEqual([
      {
        name: match.matchedAddress,
        region: "WASHINGTON, DC",
        latitude: 38.8460162238,
        longitude: -76.9274872423,
        timezone: "America/New_York",
      },
    ]);
    expect(fetchMock.mock.calls[0]?.[0]?.searchParams.get("benchmark")).toBe("Public_AR_Current");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("looks up the exact NOAA station and resolves its timezone", async () => {
    const fetchMock = vi.fn(async (url: URL) =>
      url.hostname === "aviationweather.gov"
        ? Response.json([
            { icaoId: "KBDN", site: "Bend Municipal", lat: 44.09, lon: -121.2 },
            { icaoId: "KRDM", site: "Redmond Roberts Field", lat: 44.255, lon: -121.15, state: "OR", country: "US" },
          ])
        : Response.json({ timezone: "America/Los_Angeles" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await findStation(" krdm ")).toEqual([
      {
        name: "KRDM · Redmond Roberts Field",
        region: "OR, US",
        latitude: 44.255,
        longitude: -121.15,
        timezone: "America/Los_Angeles",
      },
    ]);
    expect(fetchMock.mock.calls[0]?.[0]?.pathname).toBe("/api/data/stationinfo");
  });
  it("returns no matches for an empty Census result and rejects an unrecognized timezone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) =>
        url.hostname === "geocoding.geo.census.gov"
          ? Response.json({ result: { addressMatches: [] } })
          : Response.json({ timezone: "Atlantis/Missing" }),
      ),
    );
    expect(await findAddress("999 Unmatched Avenue, Bend, OR")).toEqual([]);
    await expect(resolvePoint(42.715, -117.13)).rejects.toThrow("invalid timezone");
  });
  it("distinguishes no matches from failed upstreams and refuses malformed input", async () => {
    const fetchMock = vi.fn(async (url: URL) =>
      url.hostname === "aviationweather.gov" ? new Response(null, { status: 204 }) : new Response(null, { status: 503 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await findStation("ZZZZ")).toEqual([]);
    await expect(findAddress("999 Unnamed Rd, Bend OR")).rejects.toThrow("503");
    await expect(findStation("KRDM, KBDN")).rejects.toThrow("ICAO");
    await expect(findAddress("Bend")).rejects.toThrow("street address");
    await expect(resolvePoint(91, 0)).rejects.toThrow("Invalid coordinates");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// Provider parsing uses HTTP fixtures; PostgreSQL storage has its own integration tests.
vi.mock("./provider-archive.js", () => ({
  providerDatabase: () => ({}),
  getArchivedProviderResponse: () => Promise.resolve(null),
  saveProviderResponse: (_db: unknown, _url: URL, payload: unknown) => Promise.resolve(payload),
}));
