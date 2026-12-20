/** One validated change threshold and chronology rule for PostgreSQL and IndexedDB. */
import { resolveLocalTime } from "../personal-weather/log-domain.js";

const hour = 3_600_000;
export const watchFreshnessMs = 6 * hour;
export const maxForecastWatches = 32;
export class ForecastChangeWatchError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export interface WatchInput {
  latitude: number;
  longitude: number;
  targetAt: string;
  thresholdC: number;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function idValue(id: unknown): string {
  if (typeof id !== "string" || !uuid.test(id)) throw new ForecastChangeWatchError("Use a forecast watch ID.");
  return id;
}

/** Only future UTC hour targets up to a week away; decimals retain Celsius threshold precision. */
export function parseForecastChangeWatch(value: unknown, now = new Date()): WatchInput {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !["latitude", "longitude", "targetAt", "thresholdC"].includes(key))
  )
    throw new ForecastChangeWatchError("Choose a location, target hour, and temperature threshold.");
  const { latitude, longitude, targetAt, thresholdC } = value as Record<string, unknown>;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180
  )
    throw new ForecastChangeWatchError("Use valid numeric coordinates.");
  const stamp = typeof targetAt === "string" && /^\d{4}-\d\d-\d\dT\d\d:00:00(?:\.000)?Z$/.test(targetAt) ? Date.parse(targetAt) : NaN;
  if (
    !Number.isFinite(stamp) ||
    stamp <= now.getTime() ||
    stamp > now.getTime() + 7 * 24 * hour ||
    (new Date(stamp).toISOString() !== targetAt && new Date(stamp).toISOString().replace(".000Z", "Z") !== targetAt)
  )
    throw new ForecastChangeWatchError("Choose a UTC target hour within the next seven days.");
  if (typeof thresholdC !== "number" || !Number.isFinite(thresholdC) || thresholdC < 1 || thresholdC > 20)
    throw new ForecastChangeWatchError("Choose a change threshold from 1 to 20 °C (1.8 to 36 °F).");
  return { latitude, longitude, targetAt: new Date(stamp).toISOString(), thresholdC };
}

export function parseForecastWatchDraft(input: unknown, now = new Date()) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new ForecastChangeWatchError("Choose the time, place, and temperature threshold.");
  const { localTime, timezone, ...settings } = Object.fromEntries(Object.entries(input));
  if (typeof timezone !== "string" || !timezone || timezone.length > 64)
    throw new ForecastChangeWatchError("Choose a valid time zone.");
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); }
  catch { throw new ForecastChangeWatchError("Choose a valid time zone."); }
  return { ...parseForecastChangeWatch({ ...settings, targetAt: resolveLocalTime(localTime, timezone) }, now), timezone };
}

export type ForecastWatchReading = { id: string; value: number; at: Date; issuedAt: Date | null };

export function assessForecastChange(before: ForecastWatchReading | null, after: ForecastWatchReading, thresholdC: number) {
  if (!before) return "baseline";
  if (+after.at < +before.at || (after.id === before.id) ||
      (before.issuedAt && after.issuedAt && after.issuedAt < before.issuedAt)) return "ignore";
  const crossed = Math.abs(after.value - before.value) + 1e-9 >= thresholdC;
  return crossed && +after.at - +before.at <= watchFreshnessMs ? "notice" : "baseline";
}
