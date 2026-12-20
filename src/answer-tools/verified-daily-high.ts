/** Complete-hour aggregation and validated intake used by both archive backends. */
import { astronomyDayBounds } from "../astronomy/day.js";
import { dateInZone, record, validDay, type Point } from "../weather/model.js";
import type { Location } from "../weather/location-query.js";

const hour = 3_600_000;
export function completeLocalDailyHigh(points: Point[], start: Date, end: Date): number | null {
  const hours = new Map<number, number | null>();
  for (const { time, value } of points) {
    const stamp = Date.parse(time);
    if (!Number.isFinite(stamp) || stamp < +start || stamp >= +end || stamp % hour !== 0) continue;
    const v = value !== null && Number.isFinite(value) && value >= -120 && value <= 80 ? value : null;
    if (hours.has(stamp) && hours.get(stamp) !== v) hours.set(stamp, null);
    else hours.set(stamp, v);
  }
  const values: number[] = [];
  for (let t = Math.ceil(+start / hour) * hour; t < +end; t += hour) {
    const v = hours.get(t);
    if (v === undefined || v === null) return null;
    values.push(v);
  }
  return values.length ? Math.round(Math.max(...values) * 10) / 10 : null;
}


export interface VerifiedDailyHigh {
  date: string;
  measuredHighC: number;
  observationSource: string;
  evidenceRef: string;
  verifiedAt: string;
  windowStart: number;
  windowEnd: number;
}
export class VerifiedHighInputError extends Error { readonly status = 400; }

export function validateVerifiedDailyHighs(input: unknown, place: Location, now: Date): VerifiedDailyHigh[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 120)
    throw new VerifiedHighInputError("Provide 1–120 completed daily measurements.");
  const today = dateInZone(now, place.timezone);
  const seen = new Set<string>();
  return input.map(value => {
    const { date, measuredHighC, observationSource, evidenceRef, verifiedAt } = record(value);
    if (typeof date !== "string" || !validDay(date) || date >= today || seen.has(date) ||
        typeof measuredHighC !== "number" || !Number.isFinite(measuredHighC) || measuredHighC < -120 || measuredHighC > 80 ||
        typeof observationSource !== "string" || !observationSource.trim() || observationSource.length > 160 ||
        typeof evidenceRef !== "string" || !evidenceRef.trim() || evidenceRef.length > 500 ||
        typeof verifiedAt !== "string" || !/(?:Z|[+-]\d\d:\d\d)$/.test(verifiedAt) || !Number.isFinite(Date.parse(verifiedAt)))
      throw new VerifiedHighInputError("Each completed day requires a measured high in °C, source, evidence reference and verification timestamp.");
    const { from, to } = astronomyDayBounds(date, place.timezone);
    if (Date.parse(verifiedAt) < to || Date.parse(verifiedAt) > +now)
      throw new VerifiedHighInputError("Verify each daily high after the local day ends and no later than now.");
    seen.add(date);
    return { date, measuredHighC, observationSource: observationSource.trim(), evidenceRef: evidenceRef.trim(),
      verifiedAt: new Date(verifiedAt).toISOString(), windowStart: from, windowEnd: to };
  });
}
