/** Owner-local read model for approved website captures. An acquired snapshot is never overwritten. */
import { parseCaptureResult, type CaptureTask, type ForecastRow } from "../agent-sources/contract.js";
import type { Database } from "../storage/database.js";
import { parseForecastLocation, WeeklyForecastEvolutionError } from "../weather/location-query.js";
import { dateInZone, record, shiftDay, validDay } from "../weather/model.js";
import { publisherCondition } from "./home-weather-gov.js";
import { localHourlyStarts, type ForecastHour } from "./forecast-periods.js";

const captureId = /^site-([a-z0-9][a-z0-9_-]{0,79})$/;
const label = (task: CaptureTask) => task.source.label;
const hour = 3_600_000;
const age = 24 * hour;
function captureLocation(input: unknown, now: Date) {
  const place = parseForecastLocation(input, now);
  // Collection jobs retain exact configured coordinates, not the numerical-model lookup grid.
  const query = record(input);
  return { ...place, latitude: Number(query.latitude), longitude: Number(query.longitude) };
}

interface Receipt {
  task: CaptureTask;
  result: unknown;
}

export async function homePageCaptureSources(db: Database, query: unknown) {
  const now = new Date();
  const { latitude, longitude } = captureLocation(query, now);
  const { rows } = await db.pool.query<{ id: string; label: string }>(
    `SELECT DISTINCT ON (source_id) 'site-' || source_id AS id,
      task #>> '{source,label}' AS label
      FROM source_capture_jobs
      WHERE location_key=$1 AND source_kind='published-forecast' AND state='archived' AND result IS NOT NULL
      ORDER BY source_id, requested_at DESC LIMIT 24`,
    [`${latitude},${longitude}`],
  );
  return { sources: rows };
}

async function readReceipts(db: Database, latitude: number, longitude: number, id: string, zone: string, now: Date, days: number) {
  const { rows } = await db.pool.query<Receipt>(
    `WITH candidates AS (
      SELECT task, result, (result->>'capturedAt')::timestamptz AS captured_at
      FROM source_capture_jobs WHERE location_key=$1 AND source_id=$2 AND source_kind='published-forecast'
        AND state='archived' AND result IS NOT NULL AND requested_at >= $3
    )
    SELECT DISTINCT ON ((captured_at AT TIME ZONE $5)::date) task, result
    FROM candidates WHERE captured_at <= $4
    ORDER BY (captured_at AT TIME ZONE $5)::date, captured_at DESC`,
    [`${latitude},${longitude}`, id, new Date(+now - days * age), now, zone],
  );
  return rows.flatMap(({ task, result }) => {
    try {
      const capture = parseCaptureResult(result, task);
      return capture.kind === "published-forecast" ? [{ capture, source: label(task) }] : [];
    } catch {
      // Bad persisted rows cannot produce an invented or substituted forecast.
      return [];
    }
  });
}

const current = { time: null, temperature: null, apparentTemperature: null, windKmh: null, gustKmh: null, condition: null, daylight: null };

function localTime(stamp: string, zone: string) {
  const instant = new Date(stamp);
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  return dateInZone(instant, zone) + "T" + formatter.format(instant);
}

export function pageCapturedDay(rows: readonly ForecastRow[], date: string, zone: string) {
  const points = rows.filter((row) => dateInZone(new Date(row.validAt), zone) === date);
  if (!points.length) return null;
  const temperatures = points.flatMap(({ temperatureC }) => (temperatureC === undefined ? [] : [temperatureC]));
  const winds = points.flatMap(({ windSpeedKmh }) => (windSpeedKmh === undefined ? [] : [windSpeedKmh]));
  const exact = new Map(points.map((row) => [Date.parse(row.validAt), row]));
  const hourly = localHourlyStarts(date, zone).map((stamp): ForecastHour => {
    const row = exact.get(Date.parse(stamp));
    return [row?.temperatureC ?? null, null, null, row?.windSpeedKmh ?? null];
  });
  return {
    date,
    high: temperatures.length >= 2 ? Math.max(...temperatures) : null,
    low: temperatures.length >= 2 ? Math.min(...temperatures) : null,
    temperature: temperatures.length === 1 ? temperatures[0] : null,
    condition: publisherCondition(points[0]?.condition),
    windKmh: winds.length ? Math.max(...winds) : null,
    // The capture contract does not specify an accumulation interval. Never sum these samples into daily totals.
    gustKmh: null,
    rainMm: null,
    snowfallCm: null,
    precipitationMm: null,
    hourly,
  };
}

export async function homePageCaptureWeather(db: Database, input: unknown, history: boolean, now = new Date()) {
  const query = record(input);
  const place = captureLocation(input, now);
  const id = typeof query.forecastSource === "string" && captureId.exec(query.forecastSource)?.[1];
  if (!id) throw new WeeklyForecastEvolutionError("Choose a published website capture.");
  if (query.periodDate !== undefined) throw new WeeklyForecastEvolutionError("Choose Daily to see website forecast history.");
  const today = dateInZone(now, place.timezone);
  const end = query.end ?? today;
  if (typeof end !== "string" || !validDay(end) || end < "1940-01-01" || end > shiftDay(today, 10))
    throw new WeeklyForecastEvolutionError("Choose an available forecast date.");
  const last = history && end < today ? new Date(+now - (Date.parse(today) - Date.parse(end))) : now;
  const captures = await readReceipts(db, place.latitude, place.longitude, id, place.timezone, last, history ? 22 : 8);
  const latest = captures.at(-1);
  const source = latest?.source ?? id;
  const materialize = (entry: typeof latest, date: string) => {
    if (!entry) return [];
    const hourly = pageCapturedDay(entry.capture.rows, date, place.timezone);
    const daily = entry.capture.daily?.find((row) => row.date === date);
    if (!hourly && !daily) return [];
    const day = daily
      ? {
          ...hourly,
          date,
          high: daily.highC ?? hourly?.high ?? null,
          low: daily.lowC ?? hourly?.low ?? null,
          windKmh: daily.windSpeedKmh ?? hourly?.windKmh ?? null,
          precipitationProbability: daily.precipitationProbabilityPct ?? null,
          condition: publisherCondition(daily.condition) ?? hourly?.condition ?? null,
        }
      : hourly;
    if (!day) return [];
    return [{ ...day, source: entry.source, capturedAt: entry.capture.capturedAt, issuedAt: entry.capture.issuedAt, sourceUrl: entry.capture.observedUrl }];
  };
  if (history) {
    const dates = Array.from({ length: 8 }, (_, i) => shiftDay(end, i - 7)).filter((date) => date >= "1940-01-01");
    const byDate = new Map(captures.map((entry) => [dateInZone(new Date(entry.capture.capturedAt), place.timezone), entry]));
    return {
      today,
      dates,
      source,
      actuals: [],
      forecasts: Array.from({ length: 10 }, (_, index) => {
        const lead = index + 1;
        return { lead, days: dates.flatMap((date) => materialize(byDate.get(shiftDay(date, -lead)), date)) };
      }),
      archiveUnavailable: false,
    };
  }
  const days = Array.from({ length: 11 }, (_, i) => shiftDay(today, i)).flatMap((date) => materialize(latest, date));
  return {
    source,
    current,
    days,
    stale: !!latest && +now - Date.parse(latest.capture.capturedAt) > age,
    retrievedAt: latest?.capture.capturedAt,
    terrainElevationM: null,
    hours: (latest?.capture.rows ?? []).map((row) => ({
      time: localTime(row.validAt, place.timezone),
      temperature: row.temperatureC,
      precipitationProbability: row.precipitationProbabilityPct,
      windKmh: row.windSpeedKmh,
      condition: publisherCondition(row.condition),
      precipitationMm: row.precipitationMm,
    })),
  };
}

