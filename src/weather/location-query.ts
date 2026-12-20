/** Shared validation for local-time weather requests on the server or in the browser. */
import { dateInZone, record } from "./model.js";
export type Location = { latitude: number; longitude: number; timezone: string };
export class WeeklyForecastEvolutionError extends Error {
  readonly status = 400;
}
function coordinate(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^-?\d{1,3}(?:\.\d+)?$/.test(value.trim())) return Number(value);
  return NaN;
}
export function parseWeeklyLocation(input: unknown, now: Date): Location {
  const { latitude, longitude, timezone } = record(input);
  const lat = coordinate(latitude),
    lon = coordinate(longitude);
  if (
    !Number.isFinite(lat) ||
    Math.abs(lat) > 90 ||
    !Number.isFinite(lon) ||
    Math.abs(lon) > 180 ||
    typeof timezone !== "string" ||
    !timezone ||
    timezone.length > 64 ||
    !Number.isFinite(+now)
  )
    throw new WeeklyForecastEvolutionError("Enter valid coordinates and a place timezone.");
  try {
    dateInZone(now, timezone);
  } catch {
    throw new WeeklyForecastEvolutionError("Choose a valid place timezone.");
  }
  return { latitude: Number(lat.toFixed(4)), longitude: Number(lon.toFixed(4)), timezone };
}

export type ForecastLocation = Location & { elevation?: number };

/** Optional measured ground height (metres above sea level), for forecasts only. */
export function parseForecastLocation(input: unknown, now: Date): ForecastLocation {
  const place = parseWeeklyLocation(input, now);
  const value = record(input).elevation;
  if (value === undefined) return place;
  const elevation = typeof value === "number" ? value :
    typeof value === "string" && /^-?\d{1,4}(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isFinite(elevation) || elevation < -500 || elevation > 9_000)
    throw new WeeklyForecastEvolutionError("Ground elevation must be between -500 and 9,000 metres.");
  return { ...place, elevation: Number(elevation.toFixed(1)) };
}
