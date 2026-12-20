/** Store and replay air model snapshots and fire reports without changing forecast provenance. */
import { recordCheck } from "../archive/check-receipts.js";
import { decodePayload, encodePayload } from "../storage/payload-codec.js";
import { createHash, randomUUID } from "node:crypto";
import { locationKey } from "../archive/snapshots.js";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { environmentView } from "./live-views.js";
import { dateInZone, record } from "../weather/model.js";
import { captureAir, captureFires, validateEnvironment } from "./providers.js";
import type { EnvironmentQuery, EnvironmentalCapture, EnvironmentSource } from "./providers.js";

const owner = "self-hosted";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export async function saveEnvironment(db: Database, q: EnvironmentQuery, capture: EnvironmentalCapture): Promise<boolean> {
  const key = locationKey(q),
    id = randomUUID(),
    sha = digest(capture.body);
  const body = record(JSON.parse(capture.body));
  const content = digest(
    JSON.stringify([
      capture.first,
      capture.last,
      capture.id === "cams-air-quality" ? body.hourly : capture.id === "nasa-eonet-fires" ? body.events : body,
    ]),
  );
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":" + capture.id + ":" + key]);
    const existing = await client.query<{ id: string }>(
      "SELECT id::text FROM environment_captures WHERE owner_id=$1 AND location_key=$2 AND source_id=$3 AND content_sha256=$4 ORDER BY retrieved_at ASC LIMIT 1",
      [owner, key, capture.id, content],
    );
    const reused = existing.rows[0]?.id;
    if (reused) {
      await recordCheck(client, {
        owner,
        key,
        source: capture.id,
        retrievedAt: capture.retrievedAt,
        captureId: reused,
        kind: "environment",
        reused: true,
      });
      return false;
    }
    const encoded = await encodePayload(capture.body);
    await client.query("INSERT INTO environment_payloads(sha256,body,body_gzip) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [
      sha,
      encoded.text,
      encoded.gzip,
    ]);
    const result = await client.query(
      `INSERT INTO environment_captures(id,owner_id,location_key,source_id,retrieved_at,from_date,through_date,sha256,content_sha256)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (owner_id,location_key,source_id,retrieved_at) DO NOTHING RETURNING id`,
      [id, owner, key, capture.id, capture.retrievedAt, capture.first, capture.last, sha, content],
    );
    if (!result.rowCount) return false;
    await recordCheck(client, {
      owner,
      key,
      source: capture.id,
      retrievedAt: capture.retrievedAt,
      captureId: id,
      kind: "environment",
      reused: false,
    });
    await appendEvent(client, {
      id: randomUUID(),
      type: "environment.captured",
      version: 1,
      aggregateId: id,
      aggregateSequence: 1,
      scope: { ownerId: owner },
      correlationId: id,
      recordedAt: new Date().toISOString(),
      occurredAt: capture.retrievedAt,
      payload: { captureId: id, source: capture.id, sha256: sha },
    });
    return true;
  });
}
export async function replayEnvironment(
  db: Database,
  q: EnvironmentQuery,
  source: EnvironmentSource,
): Promise<EnvironmentalCapture | null> {
  const r = await db.pool.query<{ body: string | null; body_gzip: Buffer | null; retrieved_at: Date; first: string; last: string }>(
    `SELECT p.body,p.body_gzip,c.retrieved_at,c.from_date::text AS first,c.through_date::text AS last
     FROM environment_captures c JOIN environment_payloads p USING(sha256)
     WHERE c.owner_id=$1 AND c.location_key=$2 AND c.source_id=$3 AND c.from_date <= $4::date AND c.through_date >= $4::date
     ORDER BY COALESCE((SELECT max(k.checked_at) FROM archive_checks k WHERE k.environment_capture_id=c.id),c.retrieved_at) DESC LIMIT 1`,
    [owner, locationKey(q), source, q.date],
  );
  const row = r.rows[0];
  return row
    ? {
        id: source,
        body: await decodePayload(row.body, row.body_gzip),
        retrievedAt: row.retrieved_at.toISOString(),
        first: row.first,
        last: row.last,
      }
    : null;
}
/** Air estimates and fire geography are related only by place and time, never causality. */
export function environmentDay(input: EnvironmentQuery, db?: Database) {
  return environmentView(input, db ? (q, source) => replayEnvironment(db, q, source) : undefined);
}
export async function collectEnvironment(db: Database, location: Pick<EnvironmentQuery, "latitude" | "longitude">) {
  const q = validateEnvironment({ ...location, date: dateInZone(new Date(), "UTC"), timezone: "UTC" });
  return Promise.allSettled([
    captureAir(q, 4).then((c) => saveEnvironment(db, q, c)),
    captureFires(q).then((c) => saveEnvironment(db, q, { ...c, last: q.date })),
  ]);
}
