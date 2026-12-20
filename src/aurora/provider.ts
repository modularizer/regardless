/** NOAA SWPC OVATION global one-degree grid. It is not a forecast of a person's ability to see aurora. */
import { contentSha256 } from "../storage/content-sha.js";
import { validDay } from "../weather/model.js";
import { getSource } from "../weather/upstream.js";

export const auroraEndpoint = "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json";
export const auroraDocumentation = "https://www.swpc.noaa.gov/products/aurora-30-minute-forecast";
export const auroraGridLength = 360 * 181;
export interface AuroraPoint {
  latitude: number;
  longitude: number;
}
interface Reply {
  body: string;
  retrievedAt: string;
  stale?: boolean;
}
export type AuroraRead = (url: URL, ttl: number) => Promise<Reply>;
export interface AuroraForecast {
  source: "noaa-swpc-ovation";
  observedInputAt: string;
  validAt: string;
  retrievedAt: string;
  issuedAt: null;
  cell: AuroraPoint;
  overheadModelPct: number;
  notices: string[];
}
export class AuroraError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export function auroraTime(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 40 ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) ||
    !validDay(value.slice(0, 10)) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new AuroraError("Use a valid aurora date and time with a time zone.");
  return new Date(value).toISOString();
}
export function auroraCell(point: AuroraPoint) {
  const { latitude, longitude } = point;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180
  )
    throw new AuroraError("Choose valid coordinates for the aurora grid.");
  const lat = Math.round(latitude) || 0,
    lon = (Math.round(longitude) + 360) % 360;
  return { cell: { latitude: lat, longitude: lon >= 180 ? lon - 360 : lon }, index: lon * 181 + (lat + 90) };
}
export function auroraForecast(
  cell: AuroraPoint,
  overheadModelPct: number,
  observedInputAt: string,
  validAt: string,
  retrievedAt: string,
): AuroraForecast {
  return {
    source: "noaa-swpc-ovation",
    cell,
    overheadModelPct,
    observedInputAt,
    validAt,
    retrievedAt,
    issuedAt: null,
    notices: [
      "Nearest 1° grid cell; OVATION estimates aurora at the grid location, not the odds of seeing it.",
      "Clouds, daylight, light pollution, a blocked horizon and aurora below the local horizon are not accounted for.",
      ...(Date.parse(validAt) < Date.parse(retrievedAt) ? ["This model run was already past its valid time when retrieved."] : []),
    ],
  };
}
export function parseAuroraGrid(body: string) {
  if (typeof body !== "string" || new TextEncoder().encode(body).byteLength > 2_000_000)
    throw new AuroraError("NOAA aurora grid exceeds the size limit.", 502);
  try {
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    const json = value as Record<string, unknown>,
      observedInputAt = auroraTime(json["Observation Time"]),
      validAt = auroraTime(json["Forecast Time"]);
    const list = json.coordinates;
    if (
      json["Data Format"] !== "[Longitude, Latitude, Aurora]" ||
      json.type !== "MultiPoint" ||
      !Array.isArray(list) ||
      list.length !== auroraGridLength ||
      Date.parse(validAt) < Date.parse(observedInputAt)
    )
      throw new Error();
    const grid = new Uint8Array(auroraGridLength).fill(255);
    for (const raw of list) {
      if (!Array.isArray(raw) || raw.length !== 3) throw new Error();
      const [lon, lat, pct] = raw;
      if (typeof lon !== "number" || typeof lat !== "number" || typeof pct !== "number") throw new Error();
      if (
        !Number.isInteger(lon) ||
        lon < 0 ||
        lon > 359 ||
        !Number.isInteger(lat) ||
        lat < -90 ||
        lat > 90 ||
        !Number.isInteger(pct) ||
        pct < 0 ||
        pct > 100
      )
        throw new Error();
      const index = lon * 181 + (lat + 90);
      if (grid[index] !== 255) throw new Error();
      grid[index] = pct;
    }
    return { observedInputAt, validAt, grid };
  } catch {
    throw new AuroraError("NOAA returned an unsupported or malformed aurora grid.", 502);
  }
}
export async function getAuroraForecast(point: AuroraPoint, read: AuroraRead = getSource) {
  const { cell, index } = auroraCell(point);
  const { body, retrievedAt: rawTime, stale } = await read(new URL(auroraEndpoint), 5 * 60_000),
    retrievedAt = auroraTime(rawTime);
  const { observedInputAt, validAt, grid } = parseAuroraGrid(body);
  const forecast = auroraForecast(cell, grid[index]!, observedInputAt, validAt, retrievedAt);
  if (stale) forecast.notices.push("Saved NOAA outlook; the current provider response was unavailable.");
  return {
    forecast,
    capture: { body, sha256: await contentSha256(body), grid },
  };
}
