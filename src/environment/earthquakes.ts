/** Recorded USGS catalog events, not earthquake predictions or alerts. Coverage varies by region. */
import { dateInZone, items, numberOrNull, record, shiftDay } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";
import type { EnvironmentQuery } from "./providers.js";

export const earthquakeRadiusKm = 150;
export const earthquakeMinMagnitude = 1;
const source = "USGS Earthquake Catalog";
const limit = 1000;
const rad = Math.PI / 180;
export interface EarthquakeCapture {
  id: "usgs-earthquakes";
  body: string;
  retrievedAt: string;
  first: string;
  last: string;
}
export interface EarthquakePoint {
  id: string;
  time: string;
  latitude: number;
  longitude: number;
  magnitude: number | null;
  depthKm: number | null;
  details: string;
}

function features(body: string): unknown[] {
  const data = record(JSON.parse(body));
  if (data.type !== "FeatureCollection" || !Array.isArray(data.features)) throw new Error("Unexpected USGS earthquake feed");
  return items(data.features);
}

function distance(latitude: number, longitude: number, q: EnvironmentQuery) {
  const a =
    Math.sin(((latitude - q.latitude) * rad) / 2) ** 2 +
    Math.cos(latitude * rad) * Math.cos(q.latitude * rad) * Math.sin(((longitude - q.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.max(0, Math.min(a, 1))));
}

export function earthquakePoints(body: string, q: EnvironmentQuery): { source: string; points: EarthquakePoint[] } {
  const points = new Map<string, EarthquakePoint>();
  for (const raw of features(body)) {
    const event = record(raw),
      id = event.id,
      p = record(event.properties),
      geom = record(event.geometry);
    if (typeof id !== "string" || !id || id.length > 80 || p.type !== "earthquake" || geom.type !== "Point") continue;
    const [longitude, latitude, depthKm = null] = items(geom.coordinates).map(numberOrNull);
    if (
      latitude == null ||
      longitude == null ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      distance(latitude, longitude, q) > earthquakeRadiusKm
    )
      continue;
    const epoch = numberOrNull(p.time),
      magnitude = numberOrNull(p.mag);
    if (epoch === null || !Number.isFinite(+new Date(epoch)) || (magnitude !== null && magnitude < earthquakeMinMagnitude)) continue;
    const time = new Date(epoch).toISOString();
    if (dateInZone(time, q.timezone) !== q.date) continue;
    points.set(id, {
      id,
      time,
      latitude,
      longitude,
      magnitude,
      depthKm,
      details: typeof p.place === "string" ? p.place.slice(0, 180) : "",
    });
  }
  return { source, points: [...points.values()].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id)) };
}

export async function captureEarthquakes(q: EnvironmentQuery, horizon = 0): Promise<EarthquakeCapture | null> {
  const now = new Date(),
    today = dateInZone(now, q.timezone);
  if (q.date > today) return null;
  const first = q.date;
  const expanded = shiftDay(q.date, Number.isFinite(horizon) && horizon >= 1 ? 1 : 0),
    last = expanded > today ? today : expanded;
  // Fence in all UTC offsets (including +14/-12); exact local dates are checked on read.
  const starttime = shiftDay(first, -1) + "T10:00:00Z";
  const end = shiftDay(last, 1) + "T12:00:00Z";
  const response = await getSource(
    sourceURL("https://earthquake.usgs.gov/fdsnws/event/1/query", {
      format: "geojson",
      latitude: q.latitude,
      longitude: q.longitude,
      maxradiuskm: earthquakeRadiusKm,
      // The service defaults to now when endtime is omitted; keep the cache key stable for today.
      minmagnitude: earthquakeMinMagnitude,
      eventtype: "earthquake",
      starttime,
      ...(end <= now.toISOString() ? { endtime: end } : {}),
      orderby: "time-asc",
      limit,
    }),
    3_600_000,
  );
  if (features(response.body).length >= limit) throw new Error("USGS earthquake response reached the catalog result limit for this area");
  return { id: "usgs-earthquakes", body: response.body, retrievedAt: response.retrievedAt, first, last };
}
