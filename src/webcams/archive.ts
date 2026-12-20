/** Private, append-only webcam archive and metadata reads. */
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import { Database, type DatabaseClient } from "../storage/database.js";
import { locationKey } from "../archive/snapshots.js";
import { validDay } from "../weather/model.js";
import type { WebcamFrame, WebcamCopy } from "../sync/webcam.js";
import type { WebcamImage } from "./images.js";

import { captureSlotMs as slotMs, type Camera } from "./capture-domain.js";
export { cameraIdPattern, type Camera } from "./capture-domain.js";
const owner = "self-hosted";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export async function captureDue(db: Database, camera: Camera, when = new Date()): Promise<boolean> {
  const result = await db.pool.query("SELECT 1 FROM webcam_captures WHERE owner_id=$1 AND camera_id=$2 AND slot=$3", [
    owner,
    camera.id,
    Math.floor(+when / slotMs),
  ]);
  return result.rows.length === 0;
}
export async function saveImage(db: Database, camera: Camera, image: WebcamImage, acquired = new Date()): Promise<boolean> {
  const id = randomUUID(),
    slot = Math.floor(+acquired / slotMs),
    at = acquired.toISOString();
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":webcam:" + camera.id]);
    const duplicate = await client.query("SELECT 1 FROM webcam_captures WHERE owner_id=$1 AND camera_id=$2 AND slot=$3", [
      owner,
      camera.id,
      slot,
    ]);
    if (duplicate.rows.length) return false;
    await persistWebcamFrame(client, { id, camera: camera.id, label: camera.label, credit: camera.credit,
      latitude: camera.latitude, longitude: camera.longitude, acquiredAt: at, slot, sourceKind: camera.source.kind,
      width: image.width, height: image.height, sha256: image.sha256 }, image.bytes, image.mime);
    return true;
  });
}

/** Persist a validated first capture, including restored immutable frames. */
export async function persistWebcamFrame(client: DatabaseClient, f: WebcamFrame, bytes: Buffer, mime: WebcamCopy["image"]["mime"]) {
  await client.query("INSERT INTO webcam_images(sha256,mime,bytes,width,height) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    [f.sha256,mime,bytes,f.width,f.height]);
  await client.query(
    `INSERT INTO webcam_captures(id,owner_id,camera_id,label,credit,latitude,longitude,acquired_at,slot,source_kind,sha256)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [f.id,owner,f.camera,f.label,f.credit,f.latitude,f.longitude,f.acquiredAt,f.slot,f.sourceKind,f.sha256],
  );
  await appendEvent(client,{id:randomUUID(),type:"webcam.captured",version:1,aggregateId:f.id,aggregateSequence:1,
    scope:{ownerId:owner},correlationId:f.id,occurredAt:f.acquiredAt,recordedAt:new Date().toISOString(),
    payload:{captureId:f.id,cameraId:f.camera,sha256:f.sha256}});
}

export async function webcamDay(db: Database, query: { latitude: number; longitude: number; date: string; timezone: string }) {
  locationKey(query);
  if (!validDay(query.date) || typeof query.timezone !== "string" || query.timezone.length > 64)
    throw new Error("Invalid webcam date or timezone");
  new Intl.DateTimeFormat("en", { timeZone: query.timezone });
  const result = await db.pool.query<{
    id: string;
    camera_id: string;
    label: string;
    credit: string;
    acquired_at: Date;
    width: number;
    height: number;
  }>(
    `WITH nearby AS (
       SELECT c.id, c.camera_id, c.label, c.credit, c.acquired_at, c.sha256,
         row_number() OVER (PARTITION BY c.camera_id ORDER BY c.acquired_at DESC) AS recent
       FROM webcam_captures c
       WHERE c.owner_id=$1
         AND c.acquired_at >= ($2::date::timestamp AT TIME ZONE $3)
         AND c.acquired_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
         AND sin(radians(c.latitude - $4::double precision)/2)^2
           + cos(radians(c.latitude)) * cos(radians($4::double precision))
             * sin(radians(c.longitude - $5::double precision)/2)^2 <= sin(50.0/12742.0)^2
     )
     SELECT n.id::text,n.camera_id,n.label,n.credit,n.acquired_at,i.width,i.height
     FROM nearby n JOIN webcam_images i USING(sha256)
     WHERE n.recent <= 150 ORDER BY n.acquired_at DESC LIMIT 1200`,
    [owner, query.date, query.timezone, query.latitude, query.longitude],
  );
  return result.rows.map((row) => ({
    id: row.id,
    camera: row.camera_id,
    label: row.label,
    credit: row.credit,
    acquiredAt: row.acquired_at.toISOString(),
    width: row.width,
    height: row.height,
  }));
}
export async function readImage(db: Database, id: string) {
  if (!uuid.test(id)) return null;
  const r = await db.pool.query<{ mime: string; bytes: Buffer }>(
    "SELECT i.mime,i.bytes FROM webcam_captures c JOIN webcam_images i USING(sha256) WHERE c.owner_id=$1 AND c.id=$2::uuid",
    [owner, id],
  );
  const image = r.rows[0];
  return image && (image.mime === "image/jpeg" || image.mime === "image/png") ? image : null;
}

let reader: Database | null = null;
export function localDatabase(): Database | null {
  const host = process.env.HOST ?? "127.0.0.1";
  const url = process.env.DATABASE_URL;
  if (!url || process.env.ENABLE_LOCAL_ARCHIVE !== "1" || !["127.0.0.1", "::1", "localhost"].includes(host)) return null;
  reader ??= new Database(url);
  return reader;
}
