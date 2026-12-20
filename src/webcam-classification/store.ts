import { createHash, randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import {
  ClassificationError,
  identifier,
  parseClassification,
  uuidPattern,
  type Classification,
  type ClassificationMethod,
} from "./contract.js";

const owner = "self-hosted";
interface Capture {
  id: string;
  sha256: string;
  acquired_at: Date;
  camera_id: string;
  mime: "image/png" | "image/jpeg";
  bytes: Buffer;
}
type State = "pending" | "review" | "recorded" | "rejected" | "failed";
interface Row {
  id: string;
  capture_id: string;
  sha256: string;
  observed_at: Date;
  classifier: string;
  version: string;
  method: ClassificationMethod;
  state: State;
  requested_at: Date;
  submitted_at: Date | null;
  recorded_at: Date | null;
  sequence: number;
  result: Classification | null;
}
function uuid(v: unknown) {
  if (typeof v !== "string" || !uuidPattern.test(v)) throw new ClassificationError("Use a valid webcam capture or task ID.");
  return v.toLowerCase();
}
function format(r: Row) {
  return {
    id: r.id,
    captureId: r.capture_id,
    sha256: r.sha256,
    observedAt: r.observed_at.toISOString(),
    classifier: r.classifier,
    version: r.version,
    method: r.method,
    state: r.state,
    requestedAt: r.requested_at.toISOString(),
    submittedAt: r.submitted_at?.toISOString(),
    recordedAt: r.recorded_at?.toISOString(),
    ...r.result,
  };
}
async function journal(client: DatabaseClient, row: Row) {
  const now = new Date().toISOString();
  await appendEvent(client, {
    id: randomUUID(),
    type: "webcamClassification." + row.state,
    version: 1,
    aggregateId: row.id,
    aggregateSequence: row.sequence,
    scope: { ownerId: owner },
    correlationId: row.id,
    occurredAt: now,
    recordedAt: now,
    payload: { taskId: row.id, captureId: row.capture_id, method: row.method },
  });
}
export async function createClassification(db: Database, captureId: unknown, method: unknown, classifier: unknown, version: unknown) {
  const id = uuid(captureId),
    name = identifier(classifier),
    release = identifier(version);
  if (method !== "agent" && method !== "deterministic") throw new ClassificationError("Choose agent or deterministic.");
  return db.transaction(async (client) => {
    const camera = (
      await client.query<Capture>(
        `SELECT c.id,c.sha256,c.acquired_at,c.camera_id,i.mime,i.bytes
      FROM webcam_captures c JOIN webcam_images i USING(sha256) WHERE c.owner_id=$1 AND c.id=$2`,
        [owner, id],
      )
    ).rows[0];
    if (!camera) throw new ClassificationError("No archived image with that capture ID.", 404);
    if (!["image/png", "image/jpeg"].includes(camera.mime) || createHash("sha256").update(camera.bytes).digest("hex") !== camera.sha256) {
      throw new ClassificationError("Image evidence does not match the archived hash.", 409);
    }
    const taskId = randomUUID();
    const row = (
      await client.query<Row>(
        `INSERT INTO webcam_classifications
      (id,owner_id,capture_id,sha256,observed_at,classifier,version,method,state)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending') ON CONFLICT DO NOTHING RETURNING *`,
        [taskId, owner, id, camera.sha256, camera.acquired_at, name, release, method],
      )
    ).rows[0];
    if (!row) throw new ClassificationError("This classifier version already has an active or recorded result for the image.", 409);
    await journal(client, row);
    return {
      task: {
        schema: 1,
        taskId,
        captureId: id,
        sha256: camera.sha256,
        observedAt: camera.acquired_at.toISOString(),
        cameraId: camera.camera_id,
        classifier: name,
        version: release,
        method,
        imageFile: camera.mime === "image/png" ? "image.png" : "image.jpg",
      },
      bytes: camera.bytes,
    };
  });
}
async function transition(client: DatabaseClient, row: Row, state: State, result: Classification | null) {
  const updated = (
    await client.query<Row>(
      `UPDATE webcam_classifications SET state=$2,result=$3::jsonb,
    submitted_at=CASE WHEN $3::jsonb IS NOT NULL THEN COALESCE(submitted_at,now()) ELSE NULL END,
    recorded_at=CASE WHEN $2='recorded' THEN now() ELSE NULL END,
    sequence=sequence+1 WHERE id=$1 RETURNING *`,
      [row.id, state, result === null ? null : JSON.stringify(result)],
    )
  ).rows[0];
  if (!updated) throw new Error("Missing updated webcam classification.");
  await journal(client, updated);
  return format(updated);
}
export async function submitClassification(db: Database, taskId: unknown, input: unknown, auto = false) {
  const id = uuid(taskId);
  return db.transaction(async (client) => {
    const row = (await client.query<Row>("SELECT * FROM webcam_classifications WHERE id=$1 AND owner_id=$2 FOR UPDATE", [id, owner]))
      .rows[0];
    if (!row || row.state !== "pending") throw new ClassificationError("Task not found or no longer pending.", 409);
    if (auto && row.method !== "deterministic") throw new ClassificationError("Agent results require owner review.");
    const result = parseClassification(input, { taskId: id, captureId: row.capture_id, sha256: row.sha256 });
    return transition(client, row, auto ? "recorded" : "review", result);
  });
}
export async function decideClassification(db: Database, taskId: unknown, decision: "approve" | "reject" | "fail") {
  const id = uuid(taskId);
  return db.transaction(async (client) => {
    const row = (await client.query<Row>("SELECT * FROM webcam_classifications WHERE id=$1 AND owner_id=$2 FOR UPDATE", [id, owner]))
      .rows[0];
    if (!row || (decision === "fail" ? row.state !== "pending" : row.state !== "review"))
      throw new ClassificationError("Task is not awaiting this action.", 409);
    return transition(client, row, decision === "approve" ? "recorded" : decision === "reject" ? "rejected" : "failed", row.result);
  });
}
export async function webcamClassifications(db: Database, captureId: unknown) {
  const id = uuid(captureId);
  return (
    await db.pool.query<Row>(
      `SELECT * FROM webcam_classifications WHERE owner_id=$1 AND capture_id=$2 AND state='recorded'
    ORDER BY recorded_at DESC,id LIMIT 25`,
      [owner, id],
    )
  ).rows.map(format);
}
export async function classificationTasks(db: Database, captureId?: unknown) {
  return (
    await db.pool.query<Row>(
      `SELECT * FROM webcam_classifications WHERE owner_id=$1 AND ($2::uuid IS NULL OR capture_id=$2::uuid)
    ORDER BY requested_at DESC,id LIMIT 50`,
      [owner, captureId === undefined ? null : uuid(captureId)],
    )
  ).rows.map(format);
}
