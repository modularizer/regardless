/** Open-Meteo snow depth is gridded model data, not an on-site measurement.
 * Snow cover is a separate spatial fraction. Never synthesize it from depth.
 */
import { dateInZone, items, numberOrNull, record, shiftDay, utcHour, validDay } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";
import type { EnvironmentQuery } from "./providers.js";

export interface SnowPoint {
  time: string;
  depthM: number | null;
  coverPercent: number | null;
  coverSource?: string;
}
export interface SnowCapture {
  id: "snow-cover-depth";
  body: string;
  retrievedAt: string;
  first: string;
  last: string;
}
export const snowDepthSource = "Open-Meteo modeled snow depth";
export const snowCoverSource = "NASA GEOS-FP land analysis · modeled hourly snow cover";
export const snowCoverUnavailable = "No snow-cover estimate for this time";
const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
// Metadata: https://opendap.nccs.nasa.gov/dods/GEOS-5/fp/0.25_deg/assim/tavg1_2d_lnd_Nx.info
const geosAnalysis = "https://opendap.nccs.nasa.gov/dods/GEOS-5/fp/0.25_deg/assim/tavg1_2d_lnd_Nx";
const geosIndexEpoch = Date.parse("2017-12-01T00:30:00Z");
// GrADS encodes the Unix epoch as 719164, despite its units saying "days since 1-1-1".
const gradsUnixDays = 719164;

function parseCover(
  body: string,
  expectedStart: number,
  expectedCount: number,
  latitudeIndex: number,
  longitudeIndex: number,
): SnowPoint[] {
  const lines = body
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const count = /^frsno,\s*\[(\d+)\]\[1\]\[1\]$/.exec(lines[0] ?? "");
  if (Number(count?.[1]) !== expectedCount || lines[expectedCount + 1] !== `time, [${expectedCount}]`) {
    throw new Error("Unexpected NASA snow cover response");
  }
  const times = (lines[expectedCount + 2] ?? "").split(",").map((value) => Number(value.trim()));
  if (
    times.length !== expectedCount ||
    lines[expectedCount + 3] !== "lat, [1]" ||
    lines[expectedCount + 5] !== "lon, [1]" ||
    Number(lines[expectedCount + 4]) !== -90 + latitudeIndex * 0.25 ||
    Number(lines[expectedCount + 6]) !== -180 + longitudeIndex * 0.3125
  ) {
    throw new Error("Unexpected NASA snow cover axes");
  }
  return times.flatMap((gradsTime, i): SnowPoint[] => {
    const row = /^\[(\d+)\]\[0\],\s*([+-]?\d+(?:\.\d*)?(?:e[+-]?\d+)?)$/i.exec(lines[i + 1] ?? "");
    const fraction = Number(row?.[2]);
    const time = Math.round(((gradsTime - gradsUnixDays) * dayMs) / 60_000) * 60_000;
    if (time !== expectedStart + i * hourMs || Number(row?.[1]) !== i || !Number.isFinite(fraction) || fraction < 0 || fraction > 1)
      return [];
    return [
      { time: new Date(time).toISOString(), depthM: null, coverPercent: Math.round(fraction * 10_000) / 100, coverSource: snowCoverSource },
    ];
  });
}

async function captureCover(
  q: EnvironmentQuery,
  first: string,
  last: string,
): Promise<{ body: string; retrievedAt: string; points: SnowPoint[] } | null> {
  const startTime = Math.max(geosIndexEpoch, Date.parse(first + "T00:30:00Z"));
  // Avoid querying beyond NASA's published index. This stream can lag behind
  // today; forecasts in Open-Meteo remain usable if NASA is late or unreachable.
  const publishedThrough = Math.floor((Date.now() - 24 * hourMs) / hourMs) * hourMs + hourMs / 2;
  const lastTime = Math.min(Date.parse(last + "T23:30:00Z"), publishedThrough);
  if (lastTime < startTime) return null;
  const start = Math.round((startTime - geosIndexEpoch) / hourMs);
  const end = Math.round((lastTime - geosIndexEpoch) / hourMs);
  const latitudeIndex = Math.round((q.latitude + 90) / 0.25);
  const longitudeIndex = Math.round((q.longitude + 180) / 0.3125) % 1152;
  const url = new URL(geosAnalysis + ".ascii");
  url.search = `frsno[${start}:1:${end}][${latitudeIndex}][${longitudeIndex}]`;
  const response = await getSource(url, 6 * hourMs);
  const points = parseCover(response.body, startTime, end - start + 1, latitudeIndex, longitudeIndex);
  return { body: response.body, retrievedAt: response.retrievedAt, points };
}

function snowSamples(body: string): SnowPoint[] {
  const root = record(JSON.parse(body));
  const hourly = record(root.hourly);
  const units = record(root.hourly_units);
  const depth = units.snow_depth === "m" ? items(hourly.snow_depth) : [];
  // Unit check and bounds protect zero-vs-missing semantics and prevent
  // confusing a normalized [0, 1] fraction with a measured percentage.
  const cover = units.snow_cover === "%" ? items(hourly.snow_cover) : [];
  const points = new Map<string, SnowPoint>();
  for (const [i, raw] of items(hourly.time).entries()) {
    const time = utcHour(raw);
    if (!time) continue;
    const d = numberOrNull(depth[i]),
      p = numberOrNull(cover[i]);
    const depthM = d !== null && d >= 0 ? d : null;
    const coverPercent = p !== null && p >= 0 && p <= 100 ? p : null;
    if (depthM !== null || coverPercent !== null) points.set(time, { time, depthM, coverPercent });
  }
  for (const value of items(record(root.geosFpSnowCover).points)) {
    const sample = record(value);
    const time = sample.time;
    const coverPercent = numberOrNull(sample.coverPercent);
    if (
      typeof time !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:30:00\.000Z$/.test(time) ||
      !Number.isFinite(Date.parse(time)) ||
      coverPercent === null ||
      coverPercent < 0 ||
      coverPercent > 100
    )
      continue;
    points.set(time, { time, depthM: null, coverPercent, coverSource: snowCoverSource });
  }
  return [...points.values()].sort((a, b) => a.time.localeCompare(b.time));
}

export function snowPoints(body: string, q: EnvironmentQuery): SnowPoint[] {
  return snowSamples(body).filter((point) => dateInZone(point.time, q.timezone) === q.date);
}

export async function captureSnow(q: EnvironmentQuery, horizon = 1): Promise<SnowCapture> {
  if (
    !validDay(q.date) ||
    !Number.isFinite(q.latitude) ||
    Math.abs(q.latitude) > 90 ||
    !Number.isFinite(q.longitude) ||
    Math.abs(q.longitude) > 180 ||
    !Number.isInteger(horizon) ||
    horizon < 0 ||
    horizon > 11
  )
    throw new Error("Invalid snow request");
  const today = dateInZone(new Date(), q.timezone);
  const first = shiftDay(q.date, -1);
  const last = shiftDay(q.date, horizon);
  // A day on either side covers local dates whose hours fall on adjacent UTC dates.
  const historical = last < shiftDay(today, -7);
  const endpoint = historical ? "https://archive-api.open-meteo.com/v1/archive" : "https://api.open-meteo.com/v1/forecast";
  const [depth, cover] = await Promise.allSettled([
    getSource(
      sourceURL(endpoint, {
        latitude: q.latitude,
        longitude: q.longitude,
        timezone: "GMT",
        hourly: "snow_depth",
        start_date: first,
        end_date: last,
        ...(historical ? { models: "era5_land" } : {}),
      }),
      (historical ? 24 : 2) * hourMs,
    ),
    captureCover(q, first, last),
  ]);
  let depthBody: Record<string, unknown> = {};
  let depthSamples: SnowPoint[] = [];
  if (depth.status === "fulfilled") {
    try {
      depthBody = record(JSON.parse(depth.value.body));
      depthSamples = snowSamples(depth.value.body);
    } catch {
      /* A valid coverage capture can still be archived independently. */
    }
  }
  const coverData = cover.status === "fulfilled" ? cover.value : null;
  const body = coverData?.points.length
    ? JSON.stringify({ ...depthBody, geosFpSnowCover: coverData })
    : depth.status === "fulfilled" && depthSamples.length
      ? depth.value.body
      : "{}";
  if (!snowSamples(body).length) throw new Error("No snow samples returned");
  const retrievedAt =
    [
      ...(depth.status === "fulfilled" && depthSamples.length ? [depth.value.retrievedAt] : []),
      ...(coverData?.points.length ? [coverData.retrievedAt] : []),
    ]
      .sort()
      .at(-1) ?? new Date().toISOString();
  return { id: "snow-cover-depth", body, retrievedAt, first, last };
}
