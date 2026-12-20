/** Archived NWS storm-based shapes via the Iowa Environmental Mesonet.
 * These are original warning footprints, not all NWS alerts or evacuation notices.
 * https://mesonet.agron.iastate.edu/geojson/sbw.py?help=
 */
import { dateInZone, record, shiftDay, validDay } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";
import type { EnvironmentQuery } from "./providers.js";

type Coordinate = [number, number];
export type AlertGeometry = { type: "Polygon"; coordinates: Coordinate[][] } | { type: "MultiPolygon"; coordinates: Coordinate[][][] };
export interface ArchiveAlert {
  id: string;
  title: string;
  kind: "weather" | "evacuation";
  issuedAt: string;
  effectiveAt: string | null;
  expiresAt: string | null;
  areas: string[];
  geometry: AlertGeometry | null;
  source: string;
  maxHailDiameterMm?: number | null;
}
export interface AlertCapture {
  id: "weather-alerts";
  body: string;
  retrievedAt: string;
  first: string;
  last: string;
}
export const weatherAlertSource = "NWS storm-based warnings (Iowa Environmental Mesonet)";
const endpoint = "https://mesonet.agron.iastate.edu/geojson/sbw.geojson";
const dayMs = 86_400_000;

function position(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [lon, lat] = value;
  if (typeof lon !== "number" || typeof lat !== "number" || !Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  return Math.abs(lon) > 180 || Math.abs(lat) > 90 ? null : [lon, lat];
}
export function parseAlertGeometry(raw: unknown): AlertGeometry | null {
  const g = record(raw);
  if (!Array.isArray(g.coordinates)) return null;
  const groups = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  if (!groups.length) return null;
  let vertices = 0;
  for (const group of groups) {
    if (!Array.isArray(group) || !group.length) return null;
    for (const ring of group) {
      if (!Array.isArray(ring) || ring.length < 4 || (vertices += ring.length) > 20_000) return null;
      const points = ring.map(position);
      if (points.includes(null)) return null;
      const first = points[0],
        last = points.at(-1);
      if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) return null;
    }
  }
  return { type: g.type, coordinates: g.coordinates } as AlertGeometry;
}

// Longitude is unwrapped relative to the first vertex for dateline-crossing rings.
function ringLocation(ring: Coordinate[], longitude: number, latitude: number): "inside" | "edge" | "outside" {
  const anchor = ring[0]?.[0] ?? 0;
  const relative = (lon: number) => ((lon - anchor + 540) % 360) - 180;
  const x = relative(longitude);
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1],
      b = ring[i];
    if (!a || !b) continue;
    const ax = relative(a[0]),
      bx = relative(b[0]),
      ay = a[1],
      by = b[1];
    if (
      x >= Math.min(ax, bx) &&
      x <= Math.max(ax, bx) &&
      latitude >= Math.min(ay, by) &&
      latitude <= Math.max(ay, by) &&
      Math.abs((x - ax) * (by - ay) - (latitude - ay) * (bx - ax)) < 1e-10
    )
      return "edge";
    if (ay > latitude !== by > latitude && x < ax + ((latitude - ay) * (bx - ax)) / (by - ay)) inside = !inside;
  }
  return inside ? "inside" : "outside";
}
export function alertGeometryContains(geometry: AlertGeometry, longitude: number, latitude: number): boolean {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return false;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.some(
    ([outer, ...holes]) =>
      outer &&
      ringLocation(outer, longitude, latitude) !== "outside" &&
      holes.every((ring) => ringLocation(ring, longitude, latitude) !== "inside"),
  );
}

function at(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) || !validDay(value.slice(0, 10)))
    return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

// Using local-date boundaries, not UTC+24h, handles 23/25-hour DST dates.
function dayStart(day: string, zone: string): string {
  const mid = Date.parse(day + "T00:00:00Z");
  let lo = mid - dayMs,
    hi = mid + dayMs;
  const fmt = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  while (hi - lo > 1) {
    const t = Math.floor((hi + lo) / 2);
    if (fmt.format(t) < day) lo = t;
    else hi = t;
  }
  return new Date(hi).toISOString();
}
function collection(body: string): unknown[] {
  const data = record(JSON.parse(body));
  if (data.type !== "FeatureCollection" || !Array.isArray(data.features)) throw new Error("Unexpected IEM warning response");
  return data.features;
}
function matching(features: unknown[], q: EnvironmentQuery, first: string, end: string) {
  return features.flatMap((raw) => {
    const f = record(raw),
      p = record(f.properties),
      geometry = parseAlertGeometry(f.geometry);
    // polygon_end, not overall event expiry: follow-up messages can change the affected area.
    const effectiveAt = at(p.polygon_begin),
      expiresAt = at(p.polygon_end),
      issuedAt = at(p.issue);
    if (
      f.type !== "Feature" ||
      typeof f.id !== "string" ||
      !f.id ||
      !issuedAt ||
      !effectiveAt ||
      !expiresAt ||
      expiresAt <= effectiveAt ||
      effectiveAt >= end ||
      expiresAt <= first ||
      !geometry ||
      !alertGeometryContains(geometry, q.longitude, q.latitude) ||
      typeof p.ps !== "string" ||
      !p.ps.trim()
    )
      return [];
    // IEM documents HAILTAG in inches. Do not use the lifetime maximum,
    // which can reflect a later update outside this polygon's time window.
    const diameter = typeof p.hailtag === "number" && p.hailtag > 0 && p.hailtag <= 12 ? Math.round(p.hailtag * 254) / 10 : null;
    return [
      {
        id: f.id.slice(0, 160),
        title: p.ps.trim().slice(0, 180),
        geometry,
        issuedAt,
        effectiveAt,
        expiresAt,
        maxHailDiameterMm: diameter,
        hailInches: diameter === null ? null : p.hailtag,
      },
    ];
  });
}
export function alertPoints(body: string, q: EnvironmentQuery): { source: string; alerts: ArchiveAlert[] } {
  const first = dayStart(q.date, q.timezone),
    end = dayStart(shiftDay(q.date, 1), q.timezone);
  const alerts = new Map<string, ArchiveAlert>();
  for (const { hailInches: _hailInches, ...f } of matching(collection(body), q, first, end)) {
    alerts.set(f.id, { ...f, kind: "weather", areas: [], source: weatherAlertSource });
  }
  return {
    source: weatherAlertSource,
    alerts: [...alerts.values()].sort(
      (a, b) => (b.effectiveAt ?? b.issuedAt).localeCompare(a.effectiveAt ?? a.issuedAt) || a.id.localeCompare(b.id),
    ),
  };
}
export async function captureAlerts(q: EnvironmentQuery, horizon = 0): Promise<AlertCapture | null> {
  if (
    !validDay(q.date) ||
    q.date < "2024-01-01" ||
    !Number.isFinite(q.latitude) ||
    !Number.isFinite(q.longitude) ||
    q.latitude < 15 ||
    q.latitude > 74 ||
    (q.longitude > -60 && q.longitude < 144) ||
    Math.abs(q.longitude) > 180
  )
    return null;
  const today = dateInZone(new Date(), q.timezone);
  if (q.date > today) return null;
  const first = q.date,
    next = shiftDay(first, 1);
  const last = Number.isFinite(horizon) && horizon >= 1 && next <= today ? next : first;
  const days = first === last ? [first] : [first, last];
  const ids = new Map<string, unknown>();
  let retrievedAt = "";
  for (const day of days) {
    const sts = dayStart(day, q.timezone),
      ets = dayStart(shiftDay(day, 1), q.timezone);
    const response = await getSource(sourceURL(endpoint, { sts, ets }), (day === today ? 5 : 120) * 60_000);
    retrievedAt = response.retrievedAt > retrievedAt ? response.retrievedAt : retrievedAt;
    // Each bounded daily archive is shared by simultaneous queries in the same timezone.
    // Store only valid warning footprints overlapping this location, not the nationwide file.
    for (const f of matching(collection(response.body), q, sts, ets)) {
      ids.set(f.id, {
        type: "Feature",
        id: f.id,
        geometry: f.geometry,
        properties: { ps: f.title, issue: f.issuedAt, polygon_begin: f.effectiveAt, polygon_end: f.expiresAt, hailtag: f.hailInches },
      });
    }
  }
  return {
    id: "weather-alerts",
    body: JSON.stringify({ type: "FeatureCollection", features: [...ids.values()] }),
    retrievedAt,
    first,
    last,
  };
}
