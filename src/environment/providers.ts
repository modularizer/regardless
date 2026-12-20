/** CAMS air estimates and NASA EONET wildfire reports. Neither is a local emergency warning. */
import { locationKey } from "../archive/location-key.js";
import { dateInZone, items, numberOrNull, record, shiftDay, utcHour, validDay } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";

export interface EnvironmentQuery {
  latitude: number;
  longitude: number;
  date: string;
  timezone: string;
}
export interface AirPoint {
  time: string;
  aqi: number | null;
  pm25: number | null;
  pm10: number | null;
}
export interface FireAreaPoint {
  at: string;
  acres: number;
}
export interface FireReport {
  id: string;
  title: string;
  at: string;
  distanceKm: number;
  areaHistory?: FireAreaPoint[];
}
export type EnvironmentSource =
  | "cams-air-quality"
  | "nasa-eonet-fires"
  | "snow-cover-depth"
  | "usgs-river-stage"
  | "station-fog"
  | "noaa-hail-reports"
  | "spc-tornado-reports"
  | "noaa-lightning-reports"
  | "weather-alerts"
  | "usgs-earthquakes";
export interface EnvironmentalCapture {
  id: EnvironmentSource;
  body: string;
  retrievedAt: string;
  first: string;
  last: string;
}
export const fireRadiusKm = 150;
const hourMs = 3_600_000;

export function validateEnvironment(q: EnvironmentQuery): EnvironmentQuery {
  locationKey(q);
  if (!validDay(q.date) || q.date < "2024-01-01" || typeof q.timezone !== "string" || q.timezone.length > 64)
    throw new Error("Invalid date or timezone");
  const today = dateInZone(new Date(), q.timezone);
  if (q.date > shiftDay(today, 4)) throw new Error("Date is outside the forecast window");
  return { ...q, latitude: Number(q.latitude.toFixed(4)), longitude: Number(q.longitude.toFixed(4)) };
}
export function airPoints(body: string, q: EnvironmentQuery): AirPoint[] {
  const h = record(record(JSON.parse(body)).hourly);
  const aqi = items(h.us_aqi),
    pm25 = items(h.pm2_5),
    pm10 = items(h.pm10);
  const nonnegative = (value: unknown) => {
    const n = numberOrNull(value);
    return n !== null && n >= 0 ? n : null;
  };
  return items(h.time).flatMap((v, i): AirPoint[] => {
    const time = utcHour(v);
    if (!time || dateInZone(time, q.timezone) !== q.date) return [];
    const point = { time, aqi: nonnegative(aqi[i]), pm25: nonnegative(pm25[i]), pm10: nonnegative(pm10[i]) };
    return point.aqi === null && point.pm25 === null && point.pm10 === null ? [] : [point];
  });
}
function distance(q: EnvironmentQuery, raw: unknown): number {
  const [lon, lat] = items(raw).map(numberOrNull);
  if (lon == null || lat == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return Infinity;
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat - q.latitude) * rad) / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(q.latitude * rad) * Math.sin(((lon - q.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}
function geometryDistance(g: Record<string, unknown>, q: EnvironmentQuery): number {
  if (g.type === "Point") return distance(q, g.coordinates);
  if (g.type !== "Polygon") return Infinity;
  let closest = Infinity;
  for (const ring of items(g.coordinates)) for (const point of items(ring)) closest = Math.min(closest, distance(q, point));
  return closest;
}
function reportedAcres(geometry: Record<string, unknown>): number | null {
  const magnitude = numberOrNull(geometry.magnitudeValue);
  if (magnitude === null || magnitude < 0 || typeof geometry.magnitudeUnit !== "string") return null;
  const unit = geometry.magnitudeUnit.toLowerCase().trim();
  const factor = {
    acres: 1,
    acre: 1,
    ha: 2.47105381,
    hectares: 2.47105381,
    km2: 247.105381,
    "km²": 247.105381,
    "square kilometers": 247.105381,
    "square kilometres": 247.105381,
    "square miles": 640,
  } as const;
  for (const [name, multiplier] of Object.entries(factor)) if (unit === name) return Math.round(magnitude * multiplier * 10) / 10;
  return null;
}
export function fireReports(body: string, q: EnvironmentQuery): FireReport[] {
  const min = shiftDay(q.date, -6);
  const events = items(record(JSON.parse(body)).events);
  return events
    .flatMap((raw) => {
      const event = record(raw);
      if (typeof event.id !== "string" || typeof event.title !== "string") return [];
      let best: { at: string; distanceKm: number } | null = null;
      const areas = new Map<string, FireAreaPoint>();
      for (const gRaw of items(event.geometry)) {
        const g = record(gRaw);
        if (typeof g.date !== "string" || !/^\d{4}-\d{2}-\d{2}T.*Z$/.test(g.date) || !Number.isFinite(Date.parse(g.date))) continue;
        const local = dateInZone(g.date, q.timezone);
        if (local > q.date) continue;
        const time = new Date(g.date).toISOString();
        const acres = reportedAcres(g);
        if (acres !== null) areas.set(time, { at: time, acres });
        if (local < min) continue;
        const km = geometryDistance(g, q);
        if (km <= fireRadiusKm && (!best || time > best.at)) best = { at: time, distanceKm: Math.round(km) };
      }
      const areaHistory = [...areas.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-120);
      return best
        ? [{ id: event.id.slice(0, 80), title: event.title.slice(0, 160), ...best, ...(areaHistory.length ? { areaHistory } : {}) }]
        : [];
    })
    .sort((a, b) => b.at.localeCompare(a.at) || a.distanceKm - b.distanceKm)
    .slice(0, 12);
}
export async function captureAir(q: EnvironmentQuery, horizon = 1): Promise<EnvironmentalCapture> {
  const first = shiftDay(q.date, -1),
    last = shiftDay(q.date, horizon);
  const response = await getSource(
    sourceURL("https://air-quality-api.open-meteo.com/v1/air-quality", {
      latitude: q.latitude,
      longitude: q.longitude,
      timezone: "GMT",
      hourly: "us_aqi,pm2_5,pm10",
      start_date: first,
      end_date: last,
    }),
    2 * hourMs,
  );
  if (!items(record(record(JSON.parse(response.body)).hourly).time).length) throw new Error("No air-quality samples returned");
  return { id: "cams-air-quality", body: response.body, retrievedAt: response.retrievedAt, first, last };
}
export async function captureFires(q: EnvironmentQuery): Promise<EnvironmentalCapture> {
  const first = shiftDay(q.date, -7),
    last = shiftDay(q.date, 1);
  const dy = fireRadiusKm / 110,
    dx = Math.min(180, fireRadiusKm / (110 * Math.max(0.01, Math.cos((q.latitude * Math.PI) / 180))));
  const top = Math.min(90, q.latitude + dy),
    bottom = Math.max(-90, q.latitude - dy);
  const west = q.longitude - dx,
    east = q.longitude + dx;
  const bands: number[][] =
    dx >= 180
      ? [[-180, 180]]
      : west < -180
        ? [
            [west + 360, 180],
            [-180, east],
          ]
        : east > 180
          ? [
              [west, 180],
              [-180, east - 360],
            ]
          : [[west, east]];
  const parts = await Promise.all(
    bands.map(async ([left, right]) => {
      const r = await getSource(
        sourceURL("https://eonet.gsfc.nasa.gov/api/v3/categories/wildfires", {
          status: "all",
          start: first,
          end: last,
          bbox: [left, top, right, bottom].map((v) => v?.toFixed(3)).join(","),
          limit: 80,
        }),
        2 * hourMs,
      );
      const value = record(JSON.parse(r.body));
      if (!Array.isArray(value.events)) throw new Error("Unexpected wildfire feed");
      return { at: r.retrievedAt, events: items(value.events) };
    }),
  );
  return {
    id: "nasa-eonet-fires",
    body: JSON.stringify({ events: parts.flatMap((p) => p.events) }),
    retrievedAt:
      parts
        .map((p) => p.at)
        .sort()
        .at(-1) ?? new Date().toISOString(),
    first,
    last,
  };
}
