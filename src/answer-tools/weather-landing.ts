/** Home read model: one local-day sample per feed, with separate observations and modeled conditions. */
import { locationKey } from "../archive/snapshots.js";
import type { Database } from "../storage/database.js";
import { decodePayload } from "../storage/payload-codec.js";
import { wmoCondition } from "../weather/conditions.js";
import { record } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";
import { currentForecastHistory } from "./current-forecast-history.js";
import {
  defaultWeeklyReaders,
  parseWeeklyLocation,
  weeklyForecastEvolution,
  WeeklyForecastEvolutionError,
  type Location,
  type WeeklyPayload,
} from "./weekly-forecast-evolution.js";

export const landingHorizon = 10;
type Saved = {
  id: string;
  source_id: WeeklyPayload["family"];
  retrieved_at: Date;
  raw_payload: string | null;
  raw_payload_gzip: Buffer | null;
};

export async function readLandingCaptures(db: Database, place: Location, first: Date, last: Date, asOf: Date) {
  // Bound work by location and capture time first. Select one immutable version per
  // source/local day before reading the compressed payload. Check receipts are not new forecasts.
  const { rows } = await db.pool.query<Saved>(
    `WITH chosen AS (
       SELECT DISTINCT ON (c.source_id, (c.retrieved_at AT TIME ZONE $6)::date) c.id
       FROM forecast_captures c
       WHERE c.owner_id='self-hosted' AND c.location_key=$1 AND c.normalization_version=1
         AND c.source_id IN ('open-meteo','weather-gov')
         AND c.first_valid_at <= $3 AND c.last_valid_at >= $2 AND c.retrieved_at <= $4
         AND c.retrieved_at >= ((($4::timestamptz AT TIME ZONE $6)::date-$5::integer)::timestamp AT TIME ZONE $6)
       ORDER BY c.source_id,(c.retrieved_at AT TIME ZONE $6)::date,c.retrieved_at DESC,c.id DESC
     )
     SELECT p.id,p.source_id,p.retrieved_at,p.raw_payload,p.raw_payload_gzip
     FROM chosen JOIN forecast_version_payloads p USING(id) ORDER BY p.retrieved_at,p.id`,
    [locationKey(place), first, last, asOf, landingHorizon, place.timezone],
  );
  const snapshots: WeeklyPayload[] = [];
  let unreadable = 0;
  for (const row of rows) {
    try {
      snapshots.push({
        family: row.source_id,
        body: await decodePayload(row.raw_payload, row.raw_payload_gzip),
        retrievedAt: row.retrieved_at.toISOString(),
        captureId: row.id,
      });
    } catch {
      unreadable++;
    }
  }
  return { snapshots, unreadable };
}

const number = (x: unknown, min: number, max: number) => (typeof x === "number" && Number.isFinite(x) && x >= min && x <= max ? x : null);
async function modeledNow(place: Location, now: Date) {
  const payload = await getSource(
    sourceURL("https://api.open-meteo.com/v1/forecast", {
      latitude: place.latitude,
      longitude: place.longitude,
      timeformat: "unixtime",
      current: "temperature_2m,apparent_temperature,weather_code,is_day,cloud_cover,wind_speed_10m",
    }),
    15 * 60_000,
  );
  const current = record(record(JSON.parse(payload.body)).current);
  const epoch = number(current.time, 0, 1e10);
  const c = number(current.temperature_2m, -120, 80);
  if (c === null || epoch === null || +now - epoch * 1000 > 2 * 3_600_000 || epoch * 1000 > +now + 900_000) return null;
  const day = current.is_day === 1 ? "day" : current.is_day === 0 ? "night" : null;
  const condition = wmoCondition(current.weather_code);
  return {
    temperature: c,
    apparentTemperature: number(current.apparent_temperature, -120, 100),
    at: new Date(epoch * 1000).toISOString(),
    condition:
      day === "night" ? (condition === "clear" ? "night" : condition === "partlyCloudy" ? "partlyCloudyNight" : condition) : condition,
    daylight: day,
    cloudPercent: number(current.cloud_cover, 0, 100),
    windKmh: number(current.wind_speed_10m, 0, 300),
    source: "Open-Meteo",
  };
}

/** The hero reads a measurement when available; a model estimate is never called a measurement. */
export async function weatherLanding(db: Database | null, input: unknown, now = new Date()) {
  const place = parseWeeklyLocation(input, now);
  const { detailDate, source } = record(input);
  if (detailDate !== undefined || source !== undefined) {
    if (typeof detailDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(detailDate) || typeof source !== "string" || source.length > 64) {
      throw new WeeklyForecastEvolutionError("Choose a forecast day and source in the chart.");
    }
    const week = await landingWeek(db, place, now, { date: detailDate, source });
    const match = week.sources.find((entry) => entry.id === source);
    const pack = (v: NonNullable<typeof match>["current"]) =>
      v?.detail ? { mode: v.mode, issuedAt: v.issuedAt, retrievedAt: v.retrievedAt, detail: v.detail } : null;
    return {
      selectedDate: detailDate,
      source,
      periods: { current: pack(match?.current ?? null), history: (match?.history ?? []).map(pack).filter(Boolean) },
    };
  }
  const [hour, week, model] = await Promise.allSettled([
    currentForecastHistory(db, place, now, { saved: readLandingCaptures }),
    landingWeek(db, place, now),
    modeledNow(place, now),
  ]);
  return {
    asOf: now.toISOString(),
    horizon: landingHorizon,
    hour: hour.status === "fulfilled" ? hour.value : null,
    week: week.status === "fulfilled" ? week.value : null,
    estimate: model.status === "fulfilled" ? model.value : null,
    archiveEnabled: db !== null,
  };
}

async function landingWeek(db: Database | null, place: Location, now: Date, detail?: { date: string; source: string }) {
  return weeklyForecastEvolution(db, place, now, { ...defaultWeeklyReaders, saved: readLandingCaptures }, landingHorizon, detail);
}
