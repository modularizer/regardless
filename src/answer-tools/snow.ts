/** A local-day outcome is a human-verified report, not a model, webcam guess or snow-depth proxy. */
import { randomUUID } from "node:crypto";
import { locationKey } from "../archive/snapshots.js";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { decodePayload } from "../storage/payload-codec.js";
import { dateInZone, items, record, shiftDay, validDay } from "../weather/model.js";

const owner = "self-hosted";
const source = "weather-gov";
const dayMs = 86_400_000;
const minimumMatches = 10;

export class SnowVerificationError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function obj(x: unknown, keys: string[]) {
  if (!x || typeof x !== "object" || Array.isArray(x) || Object.keys(x).some((k) => !keys.includes(k)))
    throw new SnowVerificationError("Unexpected snow verification fields.");
  return x as Record<string, unknown>;
}
function where(r: Record<string, unknown>) {
  const { latitude, longitude, timezone } = r;
  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  )
    throw new SnowVerificationError("Use a valid location.");
  if (typeof timezone !== "string" || !/^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/.test(timezone))
    throw new SnowVerificationError("Use a valid time zone.");
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    throw new SnowVerificationError("Use a valid time zone.");
  }
  return { key: locationKey({ latitude, longitude }), timezone };
}
const validDate = (x: unknown): x is string => typeof x === "string" && x >= "1900-01-01" && validDay(x);
export function parseSnowVerification(input: unknown, now = new Date()) {
  const r = obj(input, ["latitude", "longitude", "timezone", "source", "leadDays", "fromDate", "toDate"]);
  const p = where(r),
    { leadDays } = r;
  if (r.source !== undefined && r.source !== source)
    throw new SnowVerificationError("This tool currently verifies saved Weather.gov forecasts only.");
  if (typeof leadDays !== "number" || !Number.isInteger(leadDays) || leadDays < 1 || leadDays > 7)
    throw new SnowVerificationError("Choose between one and seven days of lead time.");
  const today = dateInZone(now, p.timezone),
    toDate = r.toDate ?? shiftDay(today, -1);
  if (!validDate(toDate) || toDate >= today) throw new SnowVerificationError("Use a completed local date.");
  const fromDate = r.fromDate ?? shiftDay(toDate, -364);
  if (!validDate(fromDate) || fromDate > toDate || (Date.parse(toDate) - Date.parse(fromDate)) / dayMs >= 366)
    throw new SnowVerificationError("Choose up to 366 days ending before today.");
  return { ...p, leadDays, source, fromDate, toDate };
}

export function parseSnowOutcomes(input: unknown, now = new Date()) {
  const r = obj(input, ["latitude", "longitude", "timezone", "outcomes"]);
  const p = where(r),
    today = dateInZone(now, p.timezone);
  if (!Array.isArray(r.outcomes) || r.outcomes.length < 1 || r.outcomes.length > 366)
    throw new SnowVerificationError("Provide one to 366 observed days.");
  const seen = new Set<string>();
  const outcomes = r.outcomes.map((raw) => {
    const {
      date,
      snowed,
      observationKind,
      observationSource,
      notes = "",
    } = obj(raw, ["date", "snowed", "observationKind", "observationSource", "notes"]);
    if (!validDate(date) || date >= today || seen.has(date) || typeof snowed !== "boolean")
      throw new SnowVerificationError("Each completed local day needs one explicit snow/no-snow observation.");
    if (observationKind !== "observed" && observationKind !== "measured")
      throw new SnowVerificationError("Outcomes must be directly observed or measured.");
    if (
      typeof observationSource !== "string" ||
      !observationSource.trim() ||
      observationSource.length > 160 ||
      typeof notes !== "string" ||
      notes.length > 500 ||
      [observationSource, notes].some((v) => v.includes("\0"))
    )
      throw new SnowVerificationError("Provide an observation source and optional short notes.");
    seen.add(date);
    return { date, snowed, observationKind, observationSource: observationSource.trim(), notes: notes.trim() };
  });
  return { ...p, outcomes };
}

/** Owner-supplied outcomes are traceable and immutable; absence is never imported as no snow. */
export async function importSnowOutcomes(db: Database, input: unknown) {
  const batch = parseSnowOutcomes(input);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["snow-outcome:" + owner + ":" + batch.key + ":" + batch.timezone]);
    let inserted = 0;
    for (const r of batch.outcomes) {
      const id = randomUUID(),
        at = new Date().toISOString();
      const key = [owner, batch.key, batch.timezone, r.date, r.snowed, r.observationKind, r.observationSource, r.notes];
      const stored = await client.query(
        `INSERT INTO verified_snow_outcomes
        (owner_id,location_key,timezone,outcome_date,snowed,observation_kind,observation_source,notes,id,recorded_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
        [...key, id, at],
      );
      if (!stored.rowCount) {
        const same = await client.query(
          `SELECT 1 FROM verified_snow_outcomes WHERE owner_id=$1 AND location_key=$2 AND timezone=$3
          AND outcome_date=$4 AND snowed=$5 AND observation_kind=$6 AND observation_source=$7 AND notes=$8`,
          key,
        );
        if (!same.rows.length) throw new SnowVerificationError("A different outcome is already stored for that place and day.", 409);
        continue;
      }
      inserted++;
      await appendEvent(client, {
        id: randomUUID(),
        type: "snowOutcome.recorded",
        version: 1,
        aggregateId: id,
        aggregateSequence: 1,
        scope: { ownerId: owner },
        correlationId: id,
        occurredAt: at,
        recordedAt: at,
        payload: { outcomeId: id },
      });
    }
    return { inserted, duplicates: batch.outcomes.length - inserted };
  });
}

function timed(s: unknown): number | null {
  if (typeof s !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(s)) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}
/** Spot explicitly named snow or flurries; includes a chance and rain/snow mix, not snow level or blowing snow. */
export function observedSnowForecast(body: string, dayStart: Date, dayEnd: Date, checkedAt: Date, cutoff: Date) {
  const p = record(record(JSON.parse(body)).properties),
    issued = timed(p.updateTime);
  if (issued === null || issued > +checkedAt || issued > +cutoff) return null;
  let hasForecast = false;
  for (const raw of items(p.periods)) {
    const period = record(raw);
    const start = timed(period.startTime),
      end = timed(period.endTime),
      rawTitle = period.shortForecast;
    if (
      start === null ||
      end === null ||
      end <= start ||
      start < issued ||
      start >= +dayEnd ||
      end <= +dayStart ||
      typeof rawTitle !== "string" ||
      !rawTitle.trim() ||
      rawTitle.length > 160
    )
      continue;
    hasForecast = true;
    const title = rawTitle.toLowerCase();
    if (/\b(?:no|without|except)\s+(?:any\s+)?(?:snow|flurries)\b|\b(?:blowing|drifting)\s+snow\b|\bsnow\s+levels?\b/.test(title)) continue;
    if (/\b(?:snow|snowfall|flurries)\b/.test(title))
      return { snowPredicted: true, title: rawTitle, issuedAt: new Date(issued).toISOString() };
  }
  return hasForecast ? { snowPredicted: false, title: null, issuedAt: new Date(issued).toISOString() } : null;
}
type Evidence = {
  date: string;
  captureId: string;
  forecastCheckedAt: string;
  forecastIssuedAt: string;
  forecast: string;
  outcome: null | { snowed: boolean; kind: string; source: string };
};
export function summarizeSnow(evidence: Evidence[], coverageDays: number) {
  const matchedDays = evidence.filter((x) => x.outcome !== null).length;
  const snowDays = evidence.filter((x) => x.outcome?.snowed).length;
  const missingOutcomes = evidence.length - matchedDays;
  const rate = matchedDays >= minimumMatches ? snowDays / matchedDays : null;
  // Wilson interval describes the matched sample, not a guarantee for serially correlated storms.
  let interval: { low: number; high: number } | null = null;
  if (rate !== null) {
    const z = 1.959964,
      n = matchedDays,
      x = 1 + (z * z) / n,
      center = (rate + (z * z) / (2 * n)) / x;
    const half = (z * Math.sqrt((rate * (1 - rate) + (z * z) / (4 * n)) / n)) / x;
    interval = { low: Math.max(0, center - half), high: Math.min(1, center + half) };
  }
  return {
    coverageDays,
    forecastSnowDays: evidence.length,
    matchedDays,
    snowDays,
    missingOutcomes,
    rate,
    interval,
    minimumMatches,
    evidence: evidence.slice(0, 40),
    notice:
      rate === null
        ? "Not enough paired days to estimate a rate. Add explicit snow or no-snow observations for archived forecasts."
        : "Rate is among days with known outcomes. Nearby storm days can be related, so the sample interval can understate uncertainty.",
  };
}
interface Row {
  date: string;
  day_start: Date;
  day_end: Date;
  cutoff: Date;
  capture_id: string | null;
  checked_at: Date | null;
  raw_payload: string | null;
  raw_payload_gzip: Buffer | null;
  snowed: boolean | null;
  observation_kind: string | null;
  observation_source: string | null;
}
export async function snowReliability(db: Database, input: unknown) {
  const q = parseSnowVerification(input);
  const result = await db.pool.query<Row>(
    `WITH days AS (
    SELECT x::date AS date,x::timestamp AT TIME ZONE $3 AS day_start,
      (x::date+1)::timestamp AT TIME ZONE $3 AS day_end
    FROM generate_series($4::date::timestamp,$5::date::timestamp,interval '1 day') x
  ), limits AS (SELECT *,day_start-$6::int*interval '24 hours' AS cutoff FROM days)
  SELECT d.date::text,d.day_start,d.day_end,d.cutoff,f.capture_id,f.checked_at,p.raw_payload,p.raw_payload_gzip,
    o.snowed,o.observation_kind,o.observation_source
  FROM limits d
  LEFT JOIN LATERAL (
    SELECT c.id AS capture_id,c.source_sha256,r.checked_at
    FROM forecast_captures c
    CROSS JOIN LATERAL (
      SELECT a.checked_at FROM archive_checks a WHERE a.forecast_capture_id=c.id AND a.checked_at BETWEEN d.cutoff-interval '24 hours' AND d.cutoff
        AND a.upstream_retrieved_at<=a.checked_at AND c.retrieved_at<=a.checked_at
      UNION ALL
      SELECT c.retrieved_at WHERE c.retrieved_at BETWEEN d.cutoff-interval '24 hours' AND d.cutoff
        AND NOT EXISTS (SELECT 1 FROM archive_checks a WHERE a.forecast_capture_id=c.id)
      ORDER BY checked_at DESC LIMIT 1
    ) r
    WHERE c.owner_id=$1 AND c.location_key=$2 AND c.source_id=$7 AND c.normalization_version=1
      AND c.first_valid_at<d.day_end AND c.last_valid_at>=d.day_start
    ORDER BY r.checked_at DESC,c.id DESC LIMIT 1
  ) f ON true
  LEFT JOIN forecast_capture_payloads p ON p.source_sha256=f.source_sha256
  LEFT JOIN verified_snow_outcomes o ON o.owner_id=$1 AND o.location_key=$2 AND o.timezone=$3 AND o.outcome_date=d.date
  ORDER BY d.date DESC`,
    [owner, q.key, q.timezone, q.fromDate, q.toDate, q.leadDays, q.source],
  );
  let coverageDays = 0;
  const evidence: Evidence[] = [];
  for (const row of result.rows) {
    if (!row.capture_id || !row.checked_at) continue;
    const body = await decodePayload(row.raw_payload, row.raw_payload_gzip);
    const forecast = observedSnowForecast(body, row.day_start, row.day_end, row.checked_at, row.cutoff);
    if (!forecast) continue;
    coverageDays++;
    if (forecast.snowPredicted && forecast.title)
      evidence.push({
        date: row.date,
        captureId: row.capture_id,
        forecastCheckedAt: row.checked_at.toISOString(),
        forecastIssuedAt: forecast.issuedAt,
        forecast: forecast.title,
        outcome:
          row.snowed === null ? null : { snowed: row.snowed, kind: row.observation_kind ?? "", source: row.observation_source ?? "" },
      });
  }
  return { source: q.source, leadDays: q.leadDays, fromDate: q.fromDate, toDate: q.toDate, ...summarizeSnow(evidence, coverageDays) };
}
