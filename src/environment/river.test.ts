import { afterEach, describe, expect, it, vi } from "vitest";
import { captureRiver, riverPoints } from "./river.js";

const q = { latitude: 47.6, longitude: -122.33, date: "2026-03-08", timezone: "America/Los_Angeles" };
const collection = (...features: unknown[]) => JSON.stringify({ type: "FeatureCollection", features });
const sample = (value: string, dateTime = "2026-03-08T01:45:00-08:00") => ({ value, dateTime });
function series(siteName: string, longitude: number, value: unknown[], parameter = "00065", unit = "ft") {
  return {
    sourceInfo: { siteName, geoLocation: { geogLocation: { latitude: q.latitude, longitude } } },
    variable: { variableCode: [{ value: parameter }], unit: { unitCode: unit }, noDataValue: -999999 },
    values: [{ value }],
  };
}
const body = (...timeSeries: unknown[]) => JSON.stringify({ value: { timeSeries } });
const local = series("Test Creek", -122.4, [
  sample("7.00", "2026-03-09T00:00:00-07:00"),
  sample("9.00", "2026-03-08T02:00:00Z"),
  sample("-999999"),
  sample("Ice"),
  sample("2.45"),
  sample("0.00", "2026-03-08T04:15:00-07:00"),
  sample("2.50", "2026-03-08T01:45:00"),
]);
describe("USGS river stage", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("uses the nearest reporting station and only dated stage in feet", () => {
    expect(
      riverPoints(
        body(
          series("discharge", -122.33, [sample("999")], "00060"),
          series("meters", -122.33, [sample("999")], "00065", "m"),
          series("no measurements", -122.34, [sample("Ice")]),
          series("distant", -123.0, [sample("999")]),
          series("farther", -122.43, [sample("999")]),
          local,
        ),
        q,
      ),
    ).toEqual({
      station: "Test Creek",
      points: [
        { time: "2026-03-08T09:45:00.000Z", stageFt: 2.45 },
        { time: "2026-03-08T11:15:00.000Z", stageFt: 0 },
      ],
    });
  });
  it("retains the raw upstream body with bounded date and location filters", async () => {
    const raw = body(local);
    const fetchMock = vi.fn(async (url: URL) => new Response(url.pathname.includes("combined-metadata") ? collection() : raw));
    vi.stubGlobal("fetch", fetchMock);
    expect(await captureRiver({ ...q, longitude: -122.15 })).toMatchObject({
      id: "usgs-river-stage",
      body: raw,
      first: q.date,
      last: q.date,
    });
    const url = fetchMock.mock.calls[1]?.[0];
    expect(url?.hostname).toBe("waterservices.usgs.gov");
    expect(url?.searchParams.get("parameterCd")).toBe("00065");
    expect(url?.searchParams.get("siteType")).toBe("ST");
    expect(url?.searchParams.get("bBox")?.split(",")).toHaveLength(4);
  });
  it("discovers nearby modern gauges and preserves metadata for replay", async () => {
    const station = (id: string, longitude: number, parameter = "00065") => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [longitude, q.latitude] },
      properties: {
        monitoring_location_id: id,
        monitoring_location_name: "Test station " + id,
        parameter_code: parameter,
        site_type_code: "ST",
        unit_of_measure: "ft",
      },
    });
    const point = (id: string, value: string, unit = "ft") => ({
      type: "Feature",
      properties: {
        monitoring_location_id: id,
        parameter_code: "00065",
        unit_of_measure: unit,
        time: "2026-03-08T09:45:00Z",
        value,
      },
    });
    const closest = "USGS-12345678",
      reporting = "USGS-87654321",
      distant = "USGS-12121212";
    const metadata = collection(
      station(distant, -124),
      station(reporting, -122.4),
      station(closest, -122.33),
      station(reporting, -122.4),
      station("USGS-22222222", -122.33, "00060"),
    );
    const observations = collection(point(reporting, "0.26"), point(closest, "9"), point(reporting, "9", "m"));
    const fetchMock = vi.fn(
      async (url: URL) =>
        new Response(
          url.pathname.includes("combined-metadata")
            ? metadata
            : url.searchParams.get("monitoring_location_id") === closest
              ? collection()
              : observations,
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await captureRiver(q);
    expect(result).not.toBeNull();
    expect(JSON.parse(result!.body)).toMatchObject({ kind: "usgs-stage-v1", stationId: reporting, metadata, observations });
    const [catalogURL, closestURL, reportingURL] = fetchMock.mock.calls.map(([url]) => url);
    expect(catalogURL?.searchParams.get("bbox")?.split(",")).toHaveLength(4);
    expect(catalogURL?.searchParams.get("parameter_code")).toBe("00065");
    expect(closestURL?.searchParams.get("monitoring_location_id")).toBe(closest);
    expect(reportingURL?.searchParams.get("monitoring_location_id")).toBe(reporting);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(riverPoints(result!.body, q)).toEqual({
      station: "Test station " + reporting,
      points: [{ time: "2026-03-08T09:45:00.000Z", stageFt: 0.26 }],
    });
    expect(riverPoints(result!.body, { ...q, latitude: 35.7, longitude: 139.7 })).toEqual({ station: "", points: [] });
    expect(riverPoints(observations, q)).toEqual({ station: "", points: [] });
  });
  it("does not invent readings when no stations are available or the date is in the future", async () => {
    const fetchMock = vi.fn(async (_url: URL) => new Response(body()));
    vi.stubGlobal("fetch", fetchMock);
    expect(await captureRiver({ ...q, longitude: -122 })).toBeNull();
    expect(await captureRiver({ ...q, date: "2099-03-08" })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(() => riverPoints("{}", q)).toThrow("Unexpected USGS");
  });
});

// Provider parsing uses HTTP fixtures; PostgreSQL storage has its own integration tests.
vi.mock("../weather/provider-archive.js", () => ({
  browserOfflineArchive: false,
  providerDatabase: () => ({}),
  getArchivedProviderResponse: () => Promise.resolve(null),
  saveProviderResponse: (_db: unknown, _url: URL, payload: unknown) => Promise.resolve(payload),
}));
