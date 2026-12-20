/** Offshore numerical forecasts and station-specific tidal products have distinct provenance. */
import { contentSha256 } from "../storage/content-sha.js";
import { items, numberOrNull, record, utcHour, validDay } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";

const marineEndpoint = "https://marine-api.open-meteo.com/v1/marine";
const coopsEndpoint = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";
const stationsEndpoint = "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/";
const hour = 3_600_000;
const rad = Math.PI / 180;

export interface Point {
  latitude: number;
  longitude: number;
}
export interface Station {
  id: string;
  name: string;
}
interface Reading {
  validAt: string;
  waveHeightM?: number;
  wavePeriodS?: number;
  waveFromDegrees?: number;
  swellHeightM?: number;
  swellPeriodS?: number;
  swellFromDegrees?: number;
  windWaveHeightM?: number;
  seaSurfaceTemperatureC?: number;
  seaLevelHeightM?: number;
  tideHeightM?: number;
  waterTemperatureC?: number;
  quality?: "provisional" | "verified" | "reported";
  tideStage?: "high" | "low";
}

export const noaaMarineProducts = ["water_level", "predictions", "water_temperature"] as const;
export type NoaaMarineProduct = (typeof noaaMarineProducts)[number];
export interface MarineSeries {
  source: "open-meteo-marine" | "noaa-coops";
  kind: "forecast" | "observed";
  product: "marine-model" | NoaaMarineProduct;
  retrievedAt: string;
  issuedAt: null;
  location: Point;
  requestedLocation?: Point;
  station?: Station;
  datum?: "global-mean-sea-level" | "MLLW";
  readings: Reading[];
  notices: string[];
}

type SourceReply = { body: string; retrievedAt: string; receiptId?: string; stale?: boolean };
type SourceRead = (url: URL, ttl: number) => Promise<SourceReply>;
export type MarineResult = { series: MarineSeries; capture: SourceReply & { sha256: string; normalizationVersion: 1 } };

const fields = [
  ["wave_height", "waveHeightM", "m", 0, 50],
  ["wave_period", "wavePeriodS", "s", 0, 120],
  ["wave_direction", "waveFromDegrees", "°", 0, 360],
  ["swell_wave_height", "swellHeightM", "m", 0, 50],
  ["swell_wave_period", "swellPeriodS", "s", 0, 120],
  ["swell_wave_direction", "swellFromDegrees", "°", 0, 360],
  ["wind_wave_height", "windWaveHeightM", "m", 0, 50],
  ["sea_surface_temperature", "seaSurfaceTemperatureC", "°C", -20, 60],
  ["sea_level_height_msl", "seaLevelHeightM", "m", -50, 50],
] as const;

function numeric(value: unknown) {
  return numberOrNull(typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : value);
}
function coords(latitude: unknown, longitude: unknown): Point | null {
  const lat = numeric(latitude),
    lon = numeric(longitude);
  return lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { latitude: lat, longitude: lon } : null;
}
export function distanceKm(a: Point, b: Point) {
  const h =
    Math.sin(((a.latitude - b.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((a.longitude - b.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))));
}
async function timely(reply: SourceReply) {
  return { ...reply, sha256: await contentSha256(reply.body), normalizationVersion: 1 } as const;
}
function sorted(readings: Map<string, Reading>) {
  return [...readings.values()].sort((a, b) => a.validAt.localeCompare(b.validAt));
}

export class MarineCoverageError extends Error {}

export async function parseMarineForecast(reply: SourceReply, requestedLocation: Point): Promise<MarineResult> {
  const feed = record(JSON.parse(reply.body));
  const location = coords(feed.latitude, feed.longitude);
  if (!location || feed.utc_offset_seconds !== 0) throw new Error("Marine model response lacks valid UTC grid metadata.");
  // This API can snap inland coordinates to a sea cell; don't pretend a far-away cell represents the place.
  if (distanceKm(location, requestedLocation) > 100) throw new MarineCoverageError("No marine model grid cell within 100 km of this point.");
  const hourly = record(feed.hourly),
    units = record(feed.hourly_units),
    times = items(hourly.time);
  if (times.length > 16 * 24) throw new Error("Unexpected marine forecast length.");
  const readings = new Map<string, Reading>();
  const columns = fields.map(([key, name, unit, min, max]) => ({ name, min, max, values: units[key] === unit ? items(hourly[key]) : [] }));
  for (const [index, stamp] of times.entries()) {
    if (typeof stamp !== "string" || !validDay(stamp.slice(0, 10))) continue;
    const validAt = utcHour(stamp);
    if (!validAt || readings.has(validAt)) continue;
    const values: Omit<Reading, "validAt"> = {};
    for (const { name, min, max, values: source } of columns) {
      if (source.length !== times.length) continue;
      const value = numberOrNull(source[index]);
      if (value !== null && value >= min && value <= max) {
        values[name] = name.endsWith("Degrees") && value === 360 ? 0 : value;
      }
    }
    if (Object.keys(values).length) readings.set(validAt, { validAt, ...values });
  }
  if (readings.size === 0) throw new Error("The marine model returned no usable readings.");
  return {
    series: {
      source: "open-meteo-marine",
      kind: "forecast",
      product: "marine-model",
      retrievedAt: reply.retrievedAt,
      issuedAt: null,
      location,
      requestedLocation,
      datum: "global-mean-sea-level",
      readings: sorted(readings),
      notices: [
        "Offshore model guidance. Sea level includes tides and uses global mean sea level, not a local tide gauge datum.",
        "Not a beach-break or water-clarity forecast. Not for navigation.",
        ...(reply.stale ? ["Saved provider data; the current response was unavailable."] : []),
      ],
    },
    capture: await timely(reply),
  };
}

/** Seven UTC forecast days by default; no implicit history or backfill. */
export async function getMarineForecast(q: Point & { days?: number }, read: SourceRead = getSource): Promise<MarineResult> {
  const location = coords(q.latitude, q.longitude),
    days = q.days ?? 7;
  if (!location || !Number.isInteger(days) || days < 1 || days > 16)
    throw new Error("Choose valid ocean coordinates and 1 to 16 forecast days.");
  const { latitude, longitude } = location;
  const reply = await read(
    sourceURL(marineEndpoint, {
      latitude: latitude.toFixed(4),
      longitude: longitude.toFixed(4),
      forecast_days: days,
      timezone: "GMT",
      cell_selection: "sea",
      hourly: fields.map((f) => f[0]).join(","),
    }),
    20 * 60_000,
  );
  return parseMarineForecast(reply, location);
}

export type NoaaQuery = { station: string; date: string; product: NoaaMarineProduct };
function noaaTime(raw: unknown, day: string) {
  if (typeof raw !== "string" || !raw.startsWith(day + " ") || !/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d$/.test(raw)) return null;
  return new Date(raw.replace(" ", "T") + ":00Z").toISOString();
}
const noaaField = { water_level: "seaLevelHeightM", predictions: "tideHeightM", water_temperature: "waterTemperatureC" } as const;
function stationMetadata(value: unknown, requestedId: string) {
  const row = record(value);
  if (row.id !== requestedId || typeof row.name !== "string") return null;
  const location = coords(row.lat, row.lon ?? row.lng);
  return location ? { location, station: { id: requestedId, name: row.name.trim().slice(0, 160) || requestedId } } : null;
}
export async function parseNoaaMarine(reply: SourceReply, q: NoaaQuery, metadata?: unknown): Promise<MarineResult> {
  const feed = record(JSON.parse(reply.body));
  const predicted = q.product === "predictions";
  const readings = new Map<string, Reading>();
  const values = items(predicted ? feed.predictions : feed.data);
  if (values.length > 1450) throw new Error("Unexpected station record length.");
  const site = stationMetadata(feed.metadata, q.station) ?? (predicted ? stationMetadata(metadata, q.station) : null);
  if (!site || feed.error) throw new Error("NOAA CO-OPS has no usable data for this station, date, and product.");
  for (const raw of values) {
    const row = record(raw),
      validAt = noaaTime(row.t, q.date),
      value = numeric(row.v);
    if (!validAt || readings.has(validAt) || value === null || value < -50 || value > 60) continue;
    // Keep NOAA's provisional/verified distinction. Data without a water-level QA code are just reported observations.
    const quality = predicted ? undefined : row.q === "p" ? "provisional" : row.q === "v" ? "verified" : "reported";
    const tideStage = !predicted ? undefined : row.type === "H" ? "high" : row.type === "L" ? "low" : undefined;
    readings.set(validAt, { validAt, [noaaField[q.product]]: value, ...(quality ? { quality } : {}), ...(tideStage ? { tideStage } : {}) });
  }
  if (!readings.size) throw new Error("NOAA CO-OPS returned no readings for this UTC date.");
  return {
    series: {
      source: "noaa-coops",
      kind: predicted ? "forecast" : "observed",
      product: q.product,
      retrievedAt: reply.retrievedAt,
      issuedAt: null,
      ...site,
      ...(q.product === "water_temperature" ? {} : { datum: "MLLW" }),
      readings: sorted(readings),
      notices: [
        predicted
          ? "Predicted high and low tides, not measured water levels."
          : q.product === "water_level"
            ? "Station gauge heights, relative to Mean Lower Low Water. Recent measurements may be provisional."
            : "Water temperature measured at this station's sensor, not modeled offshore surface temperature.",
        ...(reply.stale ? ["Saved provider data; the current response was unavailable."] : []),
      ],
    },
    capture: await timely(reply),
  };
}

/** Station and UTC day must be explicit. High/low predictions also work at subordinate stations. */
export async function getNoaaMarineSeries(q: NoaaQuery, read: SourceRead = getSource): Promise<MarineResult> {
  if (!/^\d{7}$/.test(q.station) || !validDay(q.date) || !noaaMarineProducts.includes(q.product)) {
    throw new Error("Choose a seven-digit NOAA station ID, UTC date, and supported data product.");
  }
  const date = q.date.replaceAll("-", "");
  const predicted = q.product === "predictions";
  const args = {
    station: q.station,
    begin_date: date,
    end_date: date,
    product: q.product,
    units: "metric",
    time_zone: "gmt",
    format: "json",
    application: "Regardless",
    ...(q.product === "water_temperature" ? {} : { datum: "MLLW" }),
    ...(predicted ? { interval: "hilo" } : {}),
  };
  const reply = await read(sourceURL(coopsEndpoint, args), predicted ? 12 * hour : 15 * 60_000);
  const feed = record(JSON.parse(reply.body));
  const metadata =
    predicted && !feed.error && !feed.metadata
      ? items(record(JSON.parse((await read(new URL(stationsEndpoint + q.station + ".json"), 24 * hour)).body)).stations)[0]
      : undefined;
  return parseNoaaMarine(reply, q, metadata);
}

/** Meteorological bearings identify where wind comes from. Beach orientation must be separately supplied. */
export function classifyShoreWind({
  fromDegrees,
  seaFacingDegrees,
  speedKmh,
}: {
  fromDegrees: number;
  seaFacingDegrees: number;
  speedKmh: number;
}): "calm" | "onshore" | "offshore" | "cross-shore" | null {
  if (
    ![fromDegrees, seaFacingDegrees, speedKmh].every(Number.isFinite) ||
    fromDegrees < 0 ||
    fromDegrees > 360 ||
    seaFacingDegrees < 0 ||
    seaFacingDegrees > 360 ||
    speedKmh < 0
  )
    return null;
  if (speedKmh < 1) return "calm";
  const angle = Math.abs(((fromDegrees - seaFacingDegrees + 540) % 360) - 180);
  return angle < 60 ? "onshore" : angle > 120 ? "offshore" : "cross-shore";
}
