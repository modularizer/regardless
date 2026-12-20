import { describe, it, expect } from "vitest";
import { MAX_GPX_BYTES, parseGpx, summarizeGpx } from "./sports-gpx.js";

const ns = "http://www.topografix.com/GPX/1/1";
const el = (localName, children = [], attrs = {}, textContent = "") => ({
  namespaceURI: ns,
  localName,
  children,
  textContent,
  getAttribute: (name) => attrs[name] ?? null,
});
const parser = (root) =>
  class {
    parseFromString(_text, mime) {
      expect(mime).toBe("application/xml");
      return { documentElement: root, getElementsByTagNameNS: () => [] };
    }
  };
const pt = (latitude, longitude, extra = []) => el("trkpt", extra, { lat: latitude, lon: longitude });

describe("GPX import", () => {
  it("keeps track gaps and zero elevations and measures only connected segments", () => {
    const root = el("gpx", [
      el("trk", [
        el("name", [], {}, " A run "),
        el("trkseg", [
          pt("0", "0", [el("ele", [], {}, "0"), el("time", [], {}, "2026-04-03T01:00:00+01:00")]),
          pt("0", "0.01", [el("ele", [], {}, "12")]),
        ]),
        el("trkseg", [pt("45", "24")]),
      ]),
    ]);
    const result = parseGpx("<gpx/>", parser(root));
    expect(result).toMatchObject({ name: "A run", pointCount: 3, elevationGainM: 12, startedAt: "2026-04-03T00:00:00.000Z" });
    expect(result.segments.map((x) => x.length)).toEqual([2, 1]);
    expect(result.distanceKm).toBeCloseTo(1.11195);
  });
  it("rejects explicit DOCTYPE, invalid coordinates, unknown roots, and oversize input", () => {
    expect(() => parseGpx("<!DOCTYPE gpx><gpx/>")).toThrow("external data");
    expect(() => parseGpx("a".repeat(MAX_GPX_BYTES + 1))).toThrow("8 MiB");
    expect(() => parseGpx("<html/>", parser(el("html")))).toThrow("valid GPX");
    const bad = el("gpx", [el("trk", [el("trkseg", [pt("91", "0")])])]);
    expect(() => parseGpx("<gpx/>", parser(bad))).toThrow("invalid latitude");
  });
  it("preserves segment endpoints and all distances under the point cap", () => {
    const points = Array.from({ length: 8000 }, (_, i) => ({ latitude: 0, longitude: i / 10000 }));
    const last = [
      { latitude: 52, longitude: -11 },
      { latitude: 52, longitude: -11.001 },
    ];
    const result = summarizeGpx([points, last]);
    expect(result.retainedPointCount).toBeLessThanOrEqual(5000);
    expect(result.pointCount).toBe(8002);
    expect(result.segments[0].at(-1)).toEqual(points.at(-1));
    expect(result.segments[1]).toEqual(last);
    expect(result.distanceKm).toBeCloseTo(89.01, 1);
  });
});
