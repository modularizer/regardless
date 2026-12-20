/** Durable, opt-in Weather.gov forecast-change inbox. Only immutable saved captures are inputs. */
import { randomUUID } from "node:crypto";
import { locationKey } from "../archive/snapshots.js";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import { decodePayload } from "../storage/payload-codec.js";
import { personalOwner } from "../storage/personal-scope.js";
import { nwsSource, parseNws } from "../weather/nws.js";

import {
  assessForecastChange, ForecastChangeWatchError, idValue, maxForecastWatches as maxWatches,
  parseForecastChangeWatch, watchFreshnessMs as freshness,
} from "./forecast-watch-domain.js";
export { ForecastChangeWatchError, parseForecastChangeWatch } from "./forecast-watch-domain.js";

const scanLimit = 12;
interface WatchRow {
  id: string;
  owner_id: string;
  location_key: string;
  latitude: number;
  longitude: number;
  threshold_c: number;
  target_at: Date;
  created_at: Date;
  stopped_at: Date | null;
  checked_at: Date | null;
  cursor_at: Date;
  baseline_capture_id: string | null;
  baseline_at: Date | null;
  baseline_issued_at: Date | null;
  baseline_value: number | null;
}
interface CaptureRow {
  id: string;
  retrieved_at: Date;
  raw_payload: string | null;
  raw_payload_gzip: Buffer | null;
}
interface Reading {
  id: string;
  value: number;
  at: Date;
  issuedAt: Date | null;
}
interface NoticeRow {
  id: string;
  watch_id: string;
  capture_id: string;
  previous_capture_id: string;
  target_at: Date;
  detected_at: Date;
  previous_retrieved_at: Date;
  retrieved_at: Date;
  previous_issued_at: Date | null;
  issued_at: Date | null;
  previous_c: number;
  current_c: number;
}
const source = "Weather.gov";
const outputWatch = (row: WatchRow) => ({
  id: row.id,
  source,
  targetAt: row.target_at.toISOString(),
  thresholdC: row.threshold_c,
  latitude: row.latitude,
  longitude: row.longitude,
  createdAt: row.created_at.toISOString(),
  stoppedAt: row.stopped_at?.toISOString() ?? null,
  checkedAt: row.checked_at?.toISOString() ?? null,
  baselineReady: row.baseline_capture_id !== null,
});
const outputNotice = (row: NoticeRow) => ({
  id: row.id,
  watchId: row.watch_id,
  targetAt: row.target_at.toISOString(),
  detectedAt: row.detected_at.toISOString(),
  source,
  unit: "°C",
  previous: {
    captureId: row.previous_capture_id,
    retrievedAt: row.previous_retrieved_at.toISOString(),
    issuedAt: row.previous_issued_at?.toISOString() ?? null,
    value: row.previous_c,
  },
  current: {
    captureId: row.capture_id,
    retrievedAt: row.retrieved_at.toISOString(),
    issuedAt: row.issued_at?.toISOString() ?? null,
    value: row.current_c,
  },
  changeC: Math.round((row.current_c - row.previous_c) * 1e6) / 1e6,
});
async function captureReading(row: CaptureRow, target: Date): Promise<Reading | null> {
  const parsed = parseNws(await decodePayload(row.raw_payload, row.raw_payload_gzip), "temperature_2m");
  const at = target.toISOString();
  const matches = parsed.points.filter((p) => p.time === at);
  const value = matches.length === 1 ? matches[0]?.value : null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < -120 || value > 80) return null;
  const issuedAt = parsed.issuedAt ? new Date(parsed.issuedAt) : null;
  if (issuedAt && (issuedAt.getTime() > row.retrieved_at.getTime() || issuedAt >= target)) return null;
  return { id: row.id, at: row.retrieved_at, issuedAt, value };
}
const captureSelect = `SELECT c.id,c.retrieved_at,p.raw_payload,p.raw_payload_gzip
  FROM forecast_captures c JOIN forecast_capture_payloads p USING(source_sha256)
  WHERE c.owner_id='self-hosted' AND c.source_id=$1 AND c.location_key=$2 AND c.normalization_version=1
    AND c.first_valid_at <= $3 AND c.last_valid_at >= $3 AND c.retrieved_at < $3`;
async function initialBaseline(client: DatabaseClient, key: string, target: Date, now: Date) {
  const { rows } = await client.query<CaptureRow>(
    captureSelect +
      ` AND c.retrieved_at <= $4 AND c.retrieved_at >= $5
    ORDER BY c.retrieved_at DESC LIMIT $6`,
    [nwsSource, key, target, now, new Date(now.getTime() - freshness), scanLimit],
  );
  for (const row of rows) {
    const point = await captureReading(row, target);
    if (point) return point;
  }
  return null;
}

export async function createForecastChangeWatch(db: Database, input: unknown, now = new Date()) {
  const plan = parseForecastChangeWatch(input, now),
    owner = personalOwner(),
    target = new Date(plan.targetAt),
    key = locationKey(plan);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["forecast-change-create:" + owner]);
    const existing = (
      await client.query<WatchRow>(
        `SELECT * FROM forecast_change_watches WHERE owner_id=$1 AND location_key=$2
      AND target_at=$3 AND stopped_at IS NULL`,
        [owner, key, target],
      )
    ).rows[0];
    if (existing) {
      if (existing.threshold_c === plan.thresholdC) return outputWatch(existing);
      throw new ForecastChangeWatchError("An active watch already exists for this location and hour.", 409);
    }
    const limit = await client.query(
      `SELECT 1 FROM forecast_change_watches WHERE owner_id=$1 AND stopped_at IS NULL AND target_at>$2
      LIMIT $3`,
      [owner, now, maxWatches],
    );
    if ((limit.rowCount ?? 0) >= maxWatches) throw new ForecastChangeWatchError("Stop a forecast watch before adding another.", 409);
    const b = await initialBaseline(client, key, target, now);
    const made = await client.query<WatchRow>(
      `INSERT INTO forecast_change_watches
      (owner_id,id,location_key,latitude,longitude,target_at,threshold_c,created_at,cursor_at,baseline_capture_id,baseline_at,baseline_issued_at,baseline_value)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12) RETURNING *`,
      [
        owner,
        randomUUID(),
        key,
        plan.latitude,
        plan.longitude,
        target,
        plan.thresholdC,
        now,
        b?.id ?? null,
        b?.at ?? null,
        b?.issuedAt ?? null,
        b?.value ?? null,
      ],
    );
    return outputWatch(made.rows[0]!);
  });
}
export async function listForecastChangeWatches(db: Database) {
  const { rows } = await db.pool.query<WatchRow>(
    "SELECT * FROM forecast_change_watches WHERE owner_id=$1 ORDER BY created_at DESC,id LIMIT 100",
    [personalOwner()],
  );
  return rows.map(outputWatch);
}
export async function stopForecastChangeWatch(db: Database, id: unknown, now = new Date()) {
  const { rows } = await db.pool.query<WatchRow>(
    `UPDATE forecast_change_watches SET stopped_at=coalesce(stopped_at,$3)
    WHERE owner_id=$1 AND id=$2 RETURNING *`,
    [personalOwner(), idValue(id), now],
  );
  if (!rows[0]) throw new ForecastChangeWatchError("Forecast watch not found.", 404);
  return outputWatch(rows[0]);
}
export async function listForecastChangeNotices(db: Database) {
  const { rows } = await db.pool.query<NoticeRow>(
    "SELECT * FROM forecast_change_notices WHERE owner_id=$1 ORDER BY detected_at DESC,id LIMIT 100",
    [personalOwner()],
  );
  return rows.map(outputNotice);
}
function baseline(row: WatchRow): Reading | null {
  return row.baseline_capture_id && row.baseline_at && row.baseline_value !== null
    ? { id: row.baseline_capture_id, at: row.baseline_at, issuedAt: row.baseline_issued_at, value: row.baseline_value }
    : null;
}
async function appendNotice(client: DatabaseClient, w: WatchRow, before: Reading, after: Reading, now: Date) {
  const id = randomUUID(),
    eventId = randomUUID();
  // Cursor and notice share the transaction/locked watch. An event never survives without a notice.
  await appendEvent(client, {
    id: eventId,
    type: "forecast.change-significant",
    version: 1,
    aggregateId: id,
    aggregateSequence: 1,
    scope: { ownerId: w.owner_id },
    correlationId: w.id,
    occurredAt: after.at.toISOString(),
    recordedAt: now.toISOString(),
    payload: { noticeId: id, watchId: w.id, targetAt: w.target_at.toISOString(), sourceId: nwsSource },
  });
  await client.query(
    `INSERT INTO forecast_change_notices
    (id,watch_id,owner_id,event_id,capture_id,previous_capture_id,target_at,detected_at,previous_retrieved_at,retrieved_at,
     previous_issued_at,issued_at,previous_c,current_c)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [
      id,
      w.id,
      w.owner_id,
      eventId,
      after.id,
      before.id,
      w.target_at,
      now,
      before.at,
      after.at,
      before.issuedAt,
      after.issuedAt,
      before.value,
      after.value,
    ],
  );
}
async function evaluate(client: DatabaseClient, w: WatchRow, now: Date) {
  const notBefore = new Date(now.getTime() - freshness);
  const earliest = w.cursor_at > notBefore ? w.cursor_at : notBefore;
  const { rows } = await client.query<CaptureRow>(
    captureSelect + " AND c.retrieved_at > $4 AND c.retrieved_at <= $5 ORDER BY c.retrieved_at ASC LIMIT $6",
    [nwsSource, w.location_key, w.target_at, earliest, now, scanLimit],
  );
  let b = baseline(w),
    notices = 0,
    examined = 0;
  for (const row of rows) {
    const after = await captureReading(row, w.target_at);
    examined++;
    if (!after) continue;
    const change = assessForecastChange(b, after, w.threshold_c);
    if (change === "ignore") continue;
    if (change === "notice" && b) {
      await appendNotice(client, w, b, after, now);
      notices++;
    }
    b = after;
  }
  const cursor = rows.at(-1)?.retrieved_at ?? earliest;
  await client.query(
    `UPDATE forecast_change_watches SET cursor_at=$2,checked_at=$3,
    baseline_capture_id=$4,baseline_at=$5,baseline_issued_at=$6,baseline_value=$7 WHERE id=$1`,
    [w.id, cursor, now, b?.id ?? null, b?.at ?? null, b?.issuedAt ?? null, b?.value ?? null],
  );
  return { notices, examined };
}
/** An explicit worker tick across configured profiles. No fetch, UI polling, or external delivery. */
export async function runForecastChangeWatches(db: Database, now = new Date(), afterCommit?: (owners: string[]) => Promise<void>) {
  const owners = new Set<string>();
  const result = await db.transaction(async (client) => {
    const due = (
      await client.query<WatchRow>(
        `SELECT * FROM forecast_change_watches WHERE stopped_at IS NULL
      AND target_at>$1 ORDER BY checked_at NULLS FIRST,id LIMIT $2 FOR UPDATE SKIP LOCKED`,
        [now, maxWatches],
      )
    ).rows;
    let captures = 0,
      notices = 0;
    for (const watch of due) {
      const result = await evaluate(client, watch, now);
      notices += result.notices;
      captures += result.examined;
      if (result.notices > 0) owners.add(watch.owner_id);
    }
    return { watches: due.length, captures, notices, checkedAt: now.toISOString() };
  });
  if (afterCommit && owners.size) await afterCommit([...owners]);
  return result;
}
