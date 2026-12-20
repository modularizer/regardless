/** Build actual-observation pairs from the local immutable forecast archive. No webpage or hindcast is substituted. */
import { randomUUID } from "node:crypto";
import { locationKey } from "../archive/snapshots.js";
import type { Database } from "../storage/database.js";
import { decodePayload } from "../storage/payload-codec.js";
import { models, record } from "../weather/model.js";
import { completeLocalDailyHigh, validateVerifiedDailyHighs } from "./verified-daily-high.js";
export { completeLocalDailyHigh } from "./verified-daily-high.js";
import type { Point } from "../weather/model.js";
import { nwsSource, parseNws } from "../weather/nws.js";
import { parseHourly } from "../weather/providers.js";
import { calibrateDailyHigh, maxVerifiedDates } from "./forecast-calibration.js";
import type { DailyHighConfidence, DailyHighRequest, HistoricDailyHigh } from "./forecast-calibration.js";
import type { Metric, SourceForecast, TrustRule } from "./forecast-trust.js";

type Location = { latitude: number; longitude: number; timezone: string };
type Family = "open-meteo" | typeof nwsSource;
type PairRow = {
  lead_days: number;
  wall_date: string;
  window_start: Date;
  window_end: Date;
  cutoff: Date;
  measured_high_c: number;
  observation_source: string;
  source_id: Family;
  capture_id: string;
  source_sha256: string;
  retrieved_at: Date;
};
type PayloadRow = { source_sha256: string; raw_payload: string | null; raw_payload_gzip: Buffer | null };

// Select a capture available at the same local clock time and lead, independently of the measured value.
// Dates are bounded by recording availability, not by what was measured or whether the forecast was right.
export const readDailyHighPairsSQL = `
  WITH observed AS (
    SELECT outcome_date, window_start, window_end, measured_high_c, observation_source
    FROM verified_daily_highs
    WHERE owner_id='self-hosted' AND location_key=$1 AND timezone=$2
      AND recorded_at <= $3 AND verified_at <= $3 AND window_end <= $3
      AND outcome_date >= ($3::timestamptz AT TIME ZONE $2)::date-366
    ORDER BY outcome_date DESC LIMIT $4
  ), requested AS (
    SELECT o.*, l.lead_days,
      o.outcome_date-l.lead_days + ($3::timestamptz AT TIME ZONE $2)::time AS local_cutoff,
      date_bin(interval '1 hour',o.window_start+interval '3599.999 seconds',TIMESTAMPTZ '1970-01-01 UTC') AS first_sample,
      date_bin(interval '1 hour',o.window_end-interval '0.001 seconds',TIMESTAMPTZ '1970-01-01 UTC') AS last_sample
    FROM observed o CROSS JOIN unnest($5::integer[]) AS l(lead_days)
  ), cutoffs AS (
    SELECT r.*,r.local_cutoff AT TIME ZONE $2 AS cutoff FROM requested r
  )
  SELECT d.outcome_date::text AS wall_date,d.lead_days,d.window_start,d.window_end,d.cutoff,
    d.measured_high_c,d.observation_source,s.source_id,c.capture_id,c.source_sha256,c.retrieved_at
  FROM cutoffs d CROSS JOIN (VALUES ('open-meteo'),('weather-gov')) s(source_id)
  CROSS JOIN LATERAL (
    SELECT f.id::text AS capture_id,f.source_sha256,f.retrieved_at
    FROM forecast_captures f
    WHERE f.owner_id='self-hosted' AND f.location_key=$1 AND f.source_id=s.source_id
      AND f.normalization_version=1 AND f.first_valid_at <= d.first_sample AND f.last_valid_at >= d.last_sample
      AND f.retrieved_at BETWEEN d.cutoff-INTERVAL '24 hours' AND d.cutoff
    ORDER BY f.retrieved_at DESC,f.id DESC LIMIT 1
  ) c
  WHERE d.cutoff AT TIME ZONE $2=d.local_cutoff
  ORDER BY d.outcome_date,d.lead_days,s.source_id`;


function parseArchive(body: string, family: Family): { issuedAt: string | null; sources: { id: string; points: Point[] }[] } {
  if (family === nwsSource) {
    const { issuedAt, points } = parseNws(body, "temperature_2m");
    return { issuedAt, sources: [{ id: nwsSource, points }] };
  }
  const hourly = record(record(JSON.parse(body)).hourly);
  return { issuedAt: null, sources: models.map(([id]) => ({ id, points: parseHourly(hourly, "temperature_2m_" + id) })) };
}

export async function readDailyHighCases(
  db: Database,
  location: Location,
  input: {
    asOf: Date;
    metric: Metric;
    leadDays: readonly number[];
  },
): Promise<HistoricDailyHigh[]> {
  if (
    !Number.isFinite(+input.asOf) ||
    input.leadDays.length > 7 ||
    input.leadDays.some((lead) => !Number.isInteger(lead) || lead < 0 || lead > 6)
  )
    throw new RangeError("Calibration requires a valid seven-day issue and leads of 0–6 days.");
  if (input.metric !== "temperature" || !input.leadDays.length) return [];
  const leads = [...new Set(input.leadDays)];
  const { rows } = await db.pool.query<PairRow>(readDailyHighPairsSQL, [
    locationKey(location),
    location.timezone,
    input.asOf,
    maxVerifiedDates,
    leads,
  ]);
  const hashes = [...new Set(rows.map((row) => row.source_sha256))];
  const parsed = new Map<string, ReturnType<typeof parseArchive> | null>();
  const sourceByPair = new Map<PairRow, { sources: SourceForecast[]; issuedAt: string | null }>();
  for (let offset = 0; offset < hashes.length; offset += 16) {
    const { rows: payloads } = await db.pool.query<PayloadRow>(
      `SELECT source_sha256,raw_payload,raw_payload_gzip
      FROM forecast_capture_payloads WHERE source_sha256=ANY($1::text[])
      AND coalesce(octet_length(raw_payload),octet_length(raw_payload_gzip))<=4000000`,
      [hashes.slice(offset, offset + 16)],
    );
    const batch = new Map(payloads.map((p) => [p.source_sha256, p]));
    // Keep only normalized high values after each compressed batch to bound memory.
    for (const row of rows) {
      const p = batch.get(row.source_sha256);
      if (!p) continue;
      const key = row.source_id + ":" + row.source_sha256;
      if (!parsed.has(key)) {
        try {
          parsed.set(key, parseArchive(await decodePayload(p.raw_payload, p.raw_payload_gzip), row.source_id));
        } catch {
          parsed.set(key, null);
        } // unreadable forecast data never becomes an observed pair
      }
      const data = parsed.get(key);
      if (
        data &&
        (row.source_id !== nwsSource || data.issuedAt !== null) &&
        (!data.issuedAt || Date.parse(data.issuedAt) <= +row.retrieved_at)
      ) {
        const sources = data.sources.map(({ id, points }): SourceForecast => ({
          id,
          value: completeLocalDailyHigh(points, row.window_start, row.window_end),
        }));
        if (sources.some((source) => source.value !== null)) sourceByPair.set(row, { sources, issuedAt: data.issuedAt });
      }
    }
    parsed.clear();
  }
  const cases = new Map<string, HistoricDailyHigh>();
  for (const [row, { sources, issuedAt }] of sourceByPair) {
    const key = row.wall_date + ":" + row.lead_days;
    const vintage = {
      family: row.source_id,
      captureId: row.capture_id,
      retrievedAt: row.retrieved_at.toISOString(),
      issuedAt,
      cutoffAt: row.cutoff.toISOString(),
    };
    const existing = cases.get(key);
    if (existing) {
      existing.sources.push(...sources);
      existing.vintages?.push(vintage);
      continue;
    }
    cases.set(key, {
      date: row.wall_date,
      leadDays: row.lead_days,
      sources: [...sources],
      observedC: row.measured_high_c,
      observationSource: row.observation_source,
      vintages: [vintage],
    });
  }
  return [...cases.values()];
}

export async function readDailyHighCalibration(
  db: Database,
  location: Location,
  input: {
    asOf: Date;
    metric: Metric;
    days: DailyHighRequest[];
    rules: TrustRule[];
  },
): Promise<Record<string, DailyHighConfidence>> {
  const leads = input.days.filter((day) => day.sources.some((source) => source.value !== null)).map((day) => day.leadDays);
  const cases = await readDailyHighCases(db, location, { asOf: input.asOf, metric: input.metric, leadDays: leads });
  return Object.fromEntries(input.days.map((day) => [day.date, calibrateDailyHigh(cases, day, input.metric, input.rules)]));
}

/** Explicit verification from a same-location daily max record. The source and evidence are required. */
export async function recordVerifiedDailyHighs(
  db: Database,
  location: Location,
  days: readonly {
    date: string;
    measuredHighC: number;
    observationSource: string;
    evidenceRef: string;
    verifiedAt: string;
  }[],
): Promise<number> {
  const now = new Date(), key = locationKey(location);
  const validated = validateVerifiedDailyHighs(days, location, now);
  return db.transaction(async (client) => {
    let inserted = 0;
    for (const day of validated) {
      const values = [
        key,
        location.timezone,
        day.date,
        day.measuredHighC,
        day.observationSource.trim(),
        day.evidenceRef.trim(),
        day.verifiedAt,
      ];
      const result = await client.query(
        `INSERT INTO verified_daily_highs
        (owner_id,location_key,timezone,outcome_date,measured_high_c,observation_source,evidence_ref,window_start,window_end,verified_at,recorded_at,id)
        VALUES('self-hosted',$1,$2,$3::date,$4,$5,$6,$3::date::timestamp AT TIME ZONE $2,
           ($3::date+1)::timestamp AT TIME ZONE $2,$7,$8,$9)
        ON CONFLICT(owner_id,location_key,timezone,outcome_date) DO NOTHING`,
        [...values, now, randomUUID()],
      );
      if (result.rowCount === 1) {
        inserted++;
        continue;
      }
      const prior = await client.query(
        `SELECT 1 FROM verified_daily_highs WHERE owner_id='self-hosted' AND location_key=$1
        AND timezone=$2 AND outcome_date=$3 AND measured_high_c=$4 AND observation_source=$5 AND evidence_ref=$6 AND verified_at=$7`,
        values,
      );
      if (prior.rowCount !== 1) throw new Error("A different verified daily high already exists for this place and day.");
    }
    return inserted;
  });
}
