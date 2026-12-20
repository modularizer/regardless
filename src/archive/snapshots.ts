/** Append-only local captures; retrieval time is never represented as model issue time. */
import { createHash, randomUUID } from "node:crypto";
import { recordCheck } from "./check-receipts.js";
import { decodePayload, encodePayload } from "../storage/payload-codec.js";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { dateInZone, items, metrics, models, record, sameDay, shiftDay, units, utcHour, validDay } from "../weather/model.js";
import type { Series, WeatherDay } from "../weather/model.js";
import { parseHourly } from "../weather/providers.js";
import { getSource, sourceURL } from "../weather/upstream.js";

import { nwsSeries, nwsSource, parseNws, readNws } from "../weather/nws.js";

import { locationKey, type CaptureLocation } from "./location-key.js";
export { locationKey, type CaptureLocation } from "./location-key.js";
const openMeteoSource = "open-meteo";
const apparentMetric = "apparent_temperature" as const;
const captureMetrics = [...metrics, apparentMetric];
const localOwner = "self-hosted";
const version = 1;
export interface Capture {
  body: string;
  retrievedAt: string;
  sourceSha: string;
  forecastSha: string;
  first: string;
  last: string;
}

/** Reject empty input and preserve the unmodified source response for replay. */
export function captureRecord(body: string, retrievedAt: string): Capture {
  const payload = record(JSON.parse(body));
  const hourly = record(payload.hourly);
  const times = items(hourly.time)
    .map(utcHour)
    .filter((x): x is string => x !== null)
    .sort();
  const first = times[0],
    last = times.at(-1);
  if (
    !first ||
    !last ||
    !Number.isFinite(Date.parse(retrievedAt)) ||
    !models.some(([model]) => captureMetrics.some((metric) => parseHourly(hourly, metric + "_" + model).some((p) => p.value !== null)))
  )
    throw new Error("No valid forecast in capture");
  const byKey = (object: Record<string, unknown>) =>
    Object.keys(object)
      .sort()
      .map((key) => [key, object[key]]);
  const canonical = JSON.stringify([
    payload.latitude,
    payload.longitude,
    payload.elevation,
    byKey(record(payload.hourly_units)),
    byKey(hourly),
  ]);
  return {
    body,
    retrievedAt,
    sourceSha: createHash("sha256").update(body).digest("hex"),
    forecastSha: createHash("sha256").update(canonical).digest("hex"),
    first,
    last,
  };
}

export async function readLiveCapture(location: CaptureLocation): Promise<Capture> {
  const [latitude = "", longitude = ""] = locationKey(location).split(",");
  const payload = await getSource(
    sourceURL("https://api.open-meteo.com/v1/forecast", {
      latitude,
      longitude,
      hourly: [...captureMetrics, "weather_code", "cloud_cover", "wind_direction_10m", "wind_gusts_10m", "precipitation_probability"].join(
        ",",
      ),
      models: models.map(([id]) => id).join(","),
      forecast_days: 12,
      timezone: "GMT",
    }),
    15 * 60_000,
  );
  return captureRecord(payload.body, payload.retrievedAt);
}

export async function readPublishedCapture(location: CaptureLocation): Promise<Capture> {
  locationKey(location);
  const { body, retrievedAt } = await readNws(location);
  const parsed = parseNws(body, "temperature_2m");
  const times = parsed.points.map((p) => p.time).sort();
  const first = times[0],
    last = times.at(-1);
  if (!first || !last) throw new Error("No valid Weather.gov hours to archive");
  const canonical = JSON.stringify([parsed.issuedAt, parsed.periods], (_key, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
  });
  return {
    body,
    retrievedAt,
    first,
    last,
    sourceSha: createHash("sha256").update(body).digest("hex"),
    forecastSha: createHash("sha256").update(canonical).digest("hex"),
  };
}

/** Idempotently append the snapshot and its outbox notification together. */
export async function appendCapture(
  db: Database,
  location: CaptureLocation,
  capture: Capture,
  sourceId: typeof openMeteoSource | typeof nwsSource = openMeteoSource,
): Promise<boolean> {
  const key = locationKey(location),
    id = randomUUID();
  return db.transaction(async (client) => {
    // A location lock makes same-hour cron overlap safe and ensures monotonic history.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [localOwner + ":forecast:" + key]);
    const existing = await client.query<{ id: string }>(
      "SELECT id::text FROM forecast_captures WHERE owner_id=$1 AND location_key=$2 AND source_id=$3 AND forecast_sha256=$4 ORDER BY retrieved_at ASC LIMIT 1",
      [localOwner, key, sourceId, capture.forecastSha],
    );
    const reused = existing.rows[0]?.id;
    if (reused) {
      await recordCheck(client, {
        owner: localOwner,
        key,
        source: sourceId,
        retrievedAt: capture.retrievedAt,
        captureId: reused,
        kind: "forecast",
        reused: true,
      });
      return false;
    }
    const encoded = await encodePayload(capture.body);
    await client.query(
      "INSERT INTO forecast_capture_payloads(source_sha256,raw_payload,raw_payload_gzip) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
      [capture.sourceSha, encoded.text, encoded.gzip],
    );
    const saved = await client.query(
      `INSERT INTO forecast_captures(id,owner_id,location_key,source_id,source_sha256,forecast_sha256,normalization_version,retrieved_at,first_valid_at,last_valid_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (owner_id,location_key,source_id,retrieved_at) DO NOTHING RETURNING id`,
      [id, localOwner, key, sourceId, capture.sourceSha, capture.forecastSha, version, capture.retrievedAt, capture.first, capture.last],
    );
    if (!saved.rowCount) return false;
    await recordCheck(client, {
      owner: localOwner,
      key,
      source: sourceId,
      retrievedAt: capture.retrievedAt,
      captureId: id,
      kind: "forecast",
      reused: false,
    });
    await appendEvent(client, {
      id: randomUUID(),
      type: "forecast.captured",
      version,
      aggregateId: id,
      aggregateSequence: 1,
      scope: { ownerId: localOwner },
      correlationId: id,
      recordedAt: new Date().toISOString(),
      occurredAt: capture.retrievedAt,
      payload: { captureId: id, source: sourceId, sha256: capture.sourceSha },
    });
    return true;
  });
}

export interface SavedRequest extends CaptureLocation {
  date: string;
  timezone: string;
  metric: string;
  capture?: string;
}
export interface SavedResult extends Omit<WeatherDay, "metric"> {
  metric: WeatherDay["metric"] | typeof apparentMetric;
  captures: { id: string; at: string; fetchedAt: string; reused: boolean; source: string }[];
  selected: string | null;
}
/** Read weather at one captured revision. Never fetch current data as a fallback. */
export async function savedDay(db: Database, query: SavedRequest): Promise<SavedResult> {
  const key = locationKey(query);
  const metric = captureMetrics.find((x) => x === query.metric);
  const { date, timezone } = query;
  if (!metric || !validDay(date) || date < "2024-01-01" || typeof timezone !== "string" || timezone.length > 64)
    throw new Error("Enter a valid date, timezone, and measure");
  const start = Date.parse(shiftDay(date, -1) + "T00:00:00Z");
  const hours = Array.from({ length: 72 }, (_, i) => new Date(start + i * 3_600_000)).filter((hour) => dateInZone(hour, timezone) === date);
  const first = hours[0],
    last = hours.at(-1);
  if (!first || !last) throw new Error("No target hours on this local date");
  if (query.capture !== undefined && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(query.capture))
    throw new Error("Invalid capture");
  const result = await db.pool.query<{
    id: string;
    version_id: string;
    source_id: string;
    checked_at: Date;
    fetched_at: Date;
    source_at: Date;
    reused: boolean;
  }>(
    `SELECT id::text,version_id::text,source_id,checked_at,fetched_at,source_at,reused
     FROM forecast_version_receipts
     WHERE owner_id=$1 AND location_key=$2 AND first_valid_at <= $4 AND last_valid_at >= $3
     ORDER BY checked_at DESC LIMIT 30`,
    [localOwner, key, first, last],
  );
  const captures = result.rows.map((row) => ({
    id: row.id,
    at: row.checked_at.toISOString(),
    fetchedAt: row.fetched_at.toISOString(),
    reused: row.reused,
    source: row.source_id === nwsSource ? "Weather.gov" : "Open-Meteo",
  }));
  const selected = query.capture ?? captures[0]?.id ?? null;
  const base = { date, timezone, metric, unit: metric === apparentMetric ? "°C" : units[metric], captures, selected };
  const choice = result.rows.find((x) => x.id === selected);
  if (!choice) return { ...base, series: [], notices: ["No saved capture matches these coordinates and date."] };
  const raw = await db.pool.query<{ raw_payload: string | null; raw_payload_gzip: Buffer | null; normalization_version: number }>(
    `SELECT raw_payload,raw_payload_gzip,normalization_version FROM forecast_version_payloads
      WHERE owner_id=$1 AND location_key=$2 AND id=$3::uuid`,
    [localOwner, key, choice.version_id],
  );
  const sample = raw.rows[0];
  if (!sample || sample.normalization_version !== version)
    return { ...base, series: [], notices: ["This capture cannot be decoded by this version."] };
  const body = await decodePayload(sample.raw_payload, sample.raw_payload_gzip);
  if (choice.source_id === nwsSource) {
    if (metric === apparentMetric)
      return { ...base, series: [], notices: ["This Weather.gov capture does not contain feels-like temperatures."] };
    const series = nwsSeries(body, choice.source_at.toISOString(), { date, timezone, metric }, true);
    return {
      ...base,
      series: series.points.some((p) => p.value !== null) ? [series] : [],
      notices: metric === "precipitation" ? ["Weather.gov hourly publishes precipitation probability, not an amount."] : [],
    };
  }
  const hourly = record(record(JSON.parse(body)).hourly);
  const series = models
    .map(([model, label]): Series => ({
      id: model,
      label,
      kind: "local-capture",
      leadDays: null,
      issuedAt: null,
      retrievedAt: choice.source_at.toISOString(),
      provider: metric === apparentMetric ? "Saved Open-Meteo model-derived feels-like forecast" : "Saved Open-Meteo capture",
      points: sameDay(parseHourly(hourly, metric + "_" + model, "weather_code_" + model), date, timezone),
    }))
    .filter((s) => s.points.some((p) => p.value !== null));
  return { ...base, series, notices: series.length ? [] : ["This capture has no valid prediction for the selected day and measure."] };
}
