/** Owner-local task queue. Workers get short, exact-task leases, never unrestricted app tools. */
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import type { WebcamImage } from "../webcams/images.js";
import { type CaptureTask, parseCaptureResult } from "./contract.js";

type State = "queued" | "running" | "review" | "archived" | "rejected" | "failed";
type Result = ReturnType<typeof parseCaptureResult>;
interface Job {
  id: string;
  state: State;
  task: CaptureTask;
  sequence: number;
  result: Result | null;
  image_id: string | null;
  lease_token: string | null;
  lease_until: Date | null;
  message: string | null;
}

async function journal(client: DatabaseClient, job: Job) {
  const now = new Date().toISOString();
  await appendEvent(client, {
    id: randomUUID(),
    type: "sourceCapture." + job.state,
    version: 1,
    aggregateId: job.id,
    aggregateSequence: job.sequence,
    scope: { ownerId: "self-hosted" },
    correlationId: job.id,
    recordedAt: now,
    occurredAt: now,
    payload: { sourceId: job.task.source.id, state: job.state },
  });
}

export async function queue(db: Database, task: CaptureTask, scheduled = false) {
  const { source, location } = task;
  if (scheduled && (!source.cadenceMinutes || source.policy === "manual"))
    throw new Error("This source is not approved for scheduled capture");
  const slot = scheduled && source.cadenceMinutes ? Math.floor(Date.parse(task.requestedAt) / (60000 * source.cadenceMinutes)) : null;
  return db.transaction(async (client) => {
    const r = await client.query<Job>(
      `INSERT INTO source_capture_jobs
      (id,source_id,source_kind,mode,policy,task,requested_at,location_key,schedule_slot,state)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,'queued')
      ON CONFLICT DO NOTHING RETURNING *`,
      [
        task.id,
        source.id,
        source.kind,
        source.mode,
        source.policy,
        JSON.stringify(task),
        task.requestedAt,
        `${location.latitude},${location.longitude}`,
        slot,
      ],
    );
    if (r.rows[0]) await journal(client, r.rows[0]);
    return Boolean(r.rows[0]);
  });
}

export function claimPublicForecastRecovery(db: Database, sourceIds: string[]) {
  if (!sourceIds.length || sourceIds.length > 40 || !sourceIds.every((id) => /^public-[a-z0-9][a-z0-9-]{0,64}$/.test(id)))
    throw new Error("Public forecast recovery requires known publisher IDs");
  return claim(db, "browser", undefined, sourceIds);
}

export async function claim(db: Database, mode: "browser" | "automated", specificId?: string, recoverySourceIds?: string[]) {
  const recoveryOnly = recoverySourceIds
    ? "AND source_id=ANY($4::text[]) AND source_kind='published-forecast' AND policy IN ('review','auto') AND schedule_slot IS NOT NULL"
    : "";
  const recoveryAge = recoverySourceIds ? "AND requested_at >= now()-interval '6 hours'" : "";
  const token = randomUUID();
  return db.transaction(async (client) => {
    const expired = await client.query<Job>(
      `UPDATE source_capture_jobs SET state='failed', lease_token=NULL, lease_until=NULL,
      message='No capture received before the final lease expired.',sequence=sequence+1
      WHERE state='running' AND lease_until<=now() AND attempts>=3 AND mode=$1
      ${recoveryOnly.replace('$4', '$2')} RETURNING *`,
      [mode, ...(recoverySourceIds ? [recoverySourceIds] : [])],
    );
    for (const row of expired.rows) await journal(client, row);
    const r = await client.query<Job>(
      `UPDATE source_capture_jobs SET state='running', lease_token=$2, lease_until=now()+interval '10 minutes',
      attempts=attempts+1,sequence=sequence+1 WHERE id=(SELECT id FROM source_capture_jobs
      WHERE mode=$1 AND ($3::uuid IS NULL OR id=$3::uuid) AND attempts<3
      AND (state='queued' OR (state='running' AND lease_until<=now()))
      ${recoveryOnly} ${recoveryAge}
      ORDER BY requested_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
      [mode, token, specificId ?? null, ...(recoverySourceIds ? [recoverySourceIds] : [])],
    );
    const job = r.rows[0];
    if (!job) return null;
    await journal(client, job);
    return { task: job.task, leaseToken: token, expiresAt: job.lease_until?.toISOString() };
  });
}

async function archiveImage(client: DatabaseClient, job: Job, result: Result) {
  if (result.kind !== "webcam") return null;
  const { source, location } = job.task;
  const slot = Math.floor(Date.parse(result.capturedAt) / 600_000);
  const r = await client.query<{ id: string }>(
    `INSERT INTO webcam_captures
    (id,owner_id,camera_id,label,credit,latitude,longitude,acquired_at,slot,source_kind,sha256)
    SELECT $1,'self-hosted',$2,$3,$4,$5,$6,$7,$8,$9,sha256 FROM source_capture_pending_images WHERE job_id=$1
    ON CONFLICT (owner_id,camera_id,slot) DO NOTHING RETURNING id`,
    [
      job.id,
      source.id,
      source.label,
      source.origin,
      location.latitude,
      location.longitude,
      result.capturedAt,
      slot,
      source.mode === "browser" ? "file" : "https",
    ],
  );
  if (r.rows[0]) return r.rows[0].id;
  const old = await client.query<{ id: string }>(
    `SELECT c.id FROM webcam_captures c JOIN source_capture_pending_images i
    ON i.sha256=c.sha256 WHERE i.job_id=$1 AND c.owner_id='self-hosted' AND c.camera_id=$2 AND c.slot=$3`,
    [job.id, source.id, slot],
  );
  if (!old.rows[0]) throw new Error("A different webcam frame is already archived in this ten-minute slot");
  return old.rows[0].id;
}

export async function getClaimedTask(db: Database, id: string, token: string) {
  const r = await db.pool.query<Job>(
    `SELECT * FROM source_capture_jobs WHERE id=$1 AND lease_token=$2 AND lease_until>now() AND state='running'`,
    [id, token],
  );
  if (!r.rows[0]) throw new Error("This worker lease is no longer valid");
  return r.rows[0].task;
}

export async function submit(db: Database, id: string, token: string, candidate: unknown, image?: WebcamImage) {
  return db.transaction(async (client) => {
    const r = await client.query<Job>(
      `SELECT * FROM source_capture_jobs WHERE id=$1 AND lease_token=$2
      AND lease_until>now() AND state='running' FOR UPDATE`,
      [id, token],
    );
    const job = r.rows[0];
    if (!job) throw new Error("This worker lease is no longer valid");
    const result = parseCaptureResult(candidate, job.task);
    if (Date.parse(result.capturedAt) > Date.now() + 60_000 || Date.parse(result.capturedAt) < Date.now() - 15 * 60_000)
      throw new Error("Capture timestamp is outside the current worker window");
    if ((result.kind === "webcam") !== Boolean(image)) throw new Error("Webcam results require a validated image");
    if (image) {
      await client.query(`INSERT INTO webcam_images(sha256,mime,bytes,width,height) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [
        image.sha256,
        image.mime,
        image.bytes,
        image.width,
        image.height,
      ]);
      await client.query("INSERT INTO source_capture_pending_images(job_id,sha256) VALUES ($1,$2)", [id, image.sha256]);
    }
    const state = job.task.source.policy === "auto" ? "archived" : "review";
    const imageId = state === "archived" ? await archiveImage(client, job, result) : null;
    const updated = await client.query<Job>(
      `UPDATE source_capture_jobs SET state=$2, result=$3::jsonb,image_id=$4,sequence=sequence+1,
      lease_token=NULL,lease_until=NULL WHERE id=$1 RETURNING *`,
      [id, state, JSON.stringify(result), imageId],
    );
    if (!updated.rows[0]) throw new Error("Capture state did not update");
    await journal(client, updated.rows[0]);
    return state;
  });
}

export async function decide(db: Database, id: string, accept: boolean) {
  return db.transaction(async (client) => {
    const r = await client.query<Job>("SELECT * FROM source_capture_jobs WHERE id=$1 AND state='review' FOR UPDATE", [id]);
    const job = r.rows[0];
    if (!job?.result) throw new Error("This capture is not awaiting review");
    const imageId = accept ? await archiveImage(client, job, job.result) : null;
    const updated = await client.query<Job>(
      `UPDATE source_capture_jobs SET state=$2,image_id=$3,sequence=sequence+1
      WHERE id=$1 RETURNING *`,
      [id, accept ? "archived" : "rejected", imageId],
    );
    if (!updated.rows[0]) throw new Error("Capture state did not update");
    await journal(client, updated.rows[0]);
  });
}

export async function fail(db: Database, id: string, token: string) {
  return db.transaction(async (client) => {
    const r = await client.query<Job>(
      `UPDATE source_capture_jobs SET state='failed',lease_token=NULL,lease_until=NULL,
      message='Worker reported that the capture failed. No forecast was archived.',sequence=sequence+1
      WHERE id=$1 AND lease_token=$2 AND lease_until>now() AND state='running' RETURNING *`,
      [id, token],
    );
    if (!r.rows[0]) throw new Error("This worker lease is no longer valid");
    await journal(client, r.rows[0]);
  });
}

export async function status(db: Database, id?: string, includeCandidate = false) {
  const r = await db.pool.query<Job>(
    `SELECT * FROM source_capture_jobs WHERE ($1::uuid IS NULL OR id=$1::uuid)
    ORDER BY requested_at DESC,id LIMIT 30`,
    [id ?? null],
  );
  return r.rows.map((job) => {
    const result = job.state === "archived" || includeCandidate ? job.result : null,
      { source } = job.task;
    return {
      id: job.id,
      sourceId: source.id,
      sourceLabel: source.label,
      kind: source.kind,
      mode: source.mode,
      policy: source.policy,
      state: job.state,
      requestedAt: job.task.requestedAt,
      location: job.task.location,
      message: job.message,
      observedAt: result?.capturedAt,
      url: result?.observedUrl,
      issuedAt: result?.issuedAt,
      webcamImageId: job.image_id,
      ...(result?.kind === "published-forecast" && result.daily ? { daily: result.daily } : {}),
      rows:
        result?.kind === "published-forecast"
          ? result.rows.map((row) => ({
              ...row,
              rainProbabilityPct: row.precipitationProbabilityPct,
              windKmh: row.windSpeedKmh,
              summary: row.condition,
            }))
          : undefined,
    };
  });
}
