import { afterEach, describe, expect, it, vi } from "vitest";
import { alertGeometryContains, alertPoints, captureAlerts, parseAlertGeometry } from "./alerts.js";

const outer = [
  [-94, 41],
  [-90, 41],
  [-90, 44],
  [-94, 44],
  [-94, 41],
];
const hole = [
  [-93, 42],
  [-92, 42],
  [-92, 43],
  [-93, 43],
  [-93, 42],
];
const geometry = { type: "Polygon", coordinates: [outer, hole] };
const q = { latitude: 41.5, longitude: -91, date: "2024-03-10", timezone: "America/Chicago" };
const feature = (id: string, begin: string, end: string, shape: unknown = geometry) => ({
  type: "Feature",
  id,
  geometry: shape,
  properties: {
    ps: "Severe Thunderstorm Warning",
    polygon_begin: begin,
    polygon_end: end,
    issue: begin,
    expire: "2024-03-19T00:00:00Z",
    hailtag: 1.75,
    max_hailtag: 3,
  },
});
const body = (...features: unknown[]) => JSON.stringify({ type: "FeatureCollection", features });

describe("archived NWS warning footprints", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("matches boundaries, disjoint parts, and dateline crossing polygons without filling holes", () => {
    const g = parseAlertGeometry({
      type: "MultiPolygon",
      coordinates: [
        [outer, hole],
        [
          [
            [179, 40],
            [-179, 40],
            [-179, 41],
            [179, 41],
            [179, 40],
          ],
        ],
      ],
    });
    expect(g && alertGeometryContains(g, -91, 41)).toBe(true);
    expect(g && alertGeometryContains(g, -92.5, 42.5)).toBe(false);
    expect(g && alertGeometryContains(g, -179.5, 40.5)).toBe(true);
    expect(g && alertGeometryContains(g, 0, 40.5)).toBe(false);
    expect(parseAlertGeometry({ type: "Polygon", coordinates: [outer.slice(0, -1)] })).toBeNull();
  });
  it("selects footprint validity (not whole-event expiry) on the local day through DST and deduplicates", () => {
    const first = feature("overnight", "2024-03-10T05:50:00Z", "2024-03-10T06:05:00Z");
    const results = alertPoints(
      body(
        first,
        first,
        feature("ends-at-start", "2024-03-10T05:00:00Z", "2024-03-10T06:00:00Z"),
        feature("begins-at-next-midnight", "2024-03-11T05:00:00Z", "2024-03-11T05:01:00Z"),
        feature("bad", "2024-03-10T12:00:00Z", "2024-03-10T12:01:00Z", null),
      ),
      q,
    );
    expect(results.alerts).toHaveLength(1);
    expect(results.alerts[0]).toMatchObject({
      id: "overnight",
      kind: "weather",
      geometry,
      maxHailDiameterMm: 44.5,
      issuedAt: "2024-03-10T05:50:00.000Z",
      expiresAt: "2024-03-10T06:05:00.000Z",
    });
    expect(alertPoints(body(first), { ...q, latitude: 42.5, longitude: -92.5 }).alerts).toEqual([]);
  });
  it("captures a bounded archive for the location with exact local-day UTC limits", async () => {
    const f = vi.fn(
      async () =>
        new Response(
          body(
            feature("match", "2024-03-10T06:00:00Z", "2024-03-10T07:00:00Z"),
            feature("miss", "2024-03-10T06:00:00Z", "2024-03-10T07:00:00Z", { type: "Polygon", coordinates: [hole] }),
          ),
        ),
    );
    vi.stubGlobal("fetch", f);
    const capture = await captureAlerts(q);
    expect(capture && alertPoints(capture.body, q).alerts.map((a) => a.id)).toEqual(["match"]);
    expect(f).toHaveBeenCalledWith(
      expect.objectContaining({
        href: "https://mesonet.agron.iastate.edu/geojson/sbw.geojson?sts=2024-03-10T06%3A00%3A00.000Z&ets=2024-03-11T05%3A00%3A00.000Z",
      }),
      expect.anything(),
    );
    expect(await captureAlerts({ ...q, longitude: 2.34, latitude: 48.85 })).toBeNull();
  });
  it("does not report a malformed upstream body as no warnings", () => {
    expect(() => alertPoints("{}", q)).toThrow("Unexpected IEM warning");
  });
});

// Provider parsing uses HTTP fixtures; PostgreSQL storage has its own integration tests.
vi.mock("../weather/provider-archive.js", () => ({
  providerDatabase: () => ({}),
  getArchivedProviderResponse: () => Promise.resolve(null),
  saveProviderResponse: (_db: unknown, _url: URL, payload: unknown) => Promise.resolve(payload),
}));
