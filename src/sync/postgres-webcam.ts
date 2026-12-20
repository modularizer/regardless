import { randomUUID } from "node:crypto";
import type { Database, DatabaseClient } from "../storage/database.js";
import { appendEvent } from "../events/postgres.js";
import { persistWebcamFrame } from "../webcams/archive.js";
import type { Classification } from "../webcam-classification/contract.js";
import { receiptPageSize, type Cursor } from "./archive-sync.js";
import { webcamArchiveOwner, decodeWebcamCopy, encodeWebcamImage, normalizeWebcamAnalysis,
  planWebcamMerge, webcamBytes, type WebcamFrame, type WebcamCopy, type WebcamAnalysis } from "./webcam.js";

interface FrameRow {
  id: string; camera_id: string; label: string; credit: string; acquired_at: Date; slot: string | number;
  sha256: string; width: number; height: number; latitude: number; longitude: number;
  source_kind: "https" | "file"; mime: "image/jpeg" | "image/png"; bytes: Buffer;
}
interface AnalysisRow { classifier: string; version: string; result: Classification; recorded_at: Date }
function frame(row: FrameRow): WebcamFrame {
  return { id: row.id, camera: row.camera_id, label: row.label, credit: row.credit, acquiredAt: row.acquired_at.toISOString(),
    slot: Number(row.slot), sha256: row.sha256, width: row.width, height: row.height, latitude: row.latitude,
    longitude: row.longitude, sourceKind: row.source_kind };
}

async function load(client: DatabaseClient, id: string) {
  const { rows } = await client.query<FrameRow>(
    "SELECT c.*,i.mime,i.width,i.height,i.bytes FROM webcam_captures c JOIN webcam_images i USING (sha256) WHERE c.owner_id=$1 AND c.id=$2",
    [webcamArchiveOwner,id],
  );
  const row = rows[0];
  if (!row) return null;
  const capture = frame(row);
  const found = await client.query<AnalysisRow>(
    `SELECT classifier,version,result,recorded_at FROM webcam_classifications
      WHERE owner_id=$1 AND capture_id=$2 AND sha256=$3 AND method='deterministic' AND state='recorded'
      ORDER BY recorded_at DESC,id LIMIT 25`, [webcamArchiveOwner,id,capture.sha256],
  );
  return { row, frame: capture, analyses: found.rows.map(result => normalizeWebcamAnalysis({
    captureId: id, sha256: capture.sha256, classifier: result.classifier, version: result.version, method: "deterministic",
    recordedAt: result.recorded_at.toISOString(), ...result.result,
  }, capture)) };
}

async function saveAnalysis(client: DatabaseClient, item: WebcamAnalysis, frame: WebcamFrame) {
  const id = randomUUID();
  const { captureId, sha256, classifier, version, method, recordedAt, ...result } = item;
  const saved = await client.query(
    `INSERT INTO webcam_classifications(id,owner_id,capture_id,sha256,observed_at,classifier,version,method,state,requested_at,submitted_at,recorded_at,result)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,'recorded',$9,$9,$9,$10::jsonb)
    ON CONFLICT DO NOTHING RETURNING id`,
    [id,webcamArchiveOwner,captureId,sha256,frame.acquiredAt,classifier,version,method,recordedAt,JSON.stringify(result)],
  );
  if (!saved.rowCount) return false;
  const at = new Date().toISOString();
  await appendEvent(client, {id:randomUUID(), type:"webcamClassification.recorded",version:1,aggregateId:id,aggregateSequence:1,
    scope:{ownerId:webcamArchiveOwner}, correlationId:id,occurredAt:recordedAt,recordedAt:at,
    payload:{taskId:id,captureId,method}});
  return true;
}

export class PostgresWebcamSync {
  constructor(private readonly db: Database) {}
  reader = {
    list: async (after: Cursor) => {
      const { rows } = await this.db.pool.query<{ id: string }>(
        "SELECT id FROM webcam_captures WHERE owner_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3",
        [webcamArchiveOwner, after, receiptPageSize + 1],
      );
      const ids = rows.slice(0,receiptPageSize).map(row => row.id);
      return { ids, after: rows.length > receiptPageSize ? ids.at(-1) ?? null : null };
    },
    read: async (id: string) => {
      const existing = await load(this.db.pool,id);
      return existing ? { version: 1, frame: existing.frame, analyses: existing.analyses,
        image: encodeWebcamImage(existing.row.bytes,existing.row.mime) } : null;
    },
  };
  async accept(raw: unknown) {
    let incoming: WebcamCopy;
    try { incoming = await decodeWebcamCopy(raw); } catch { return "invalid"; }
    const f = incoming.frame;
    try {
      return await this.db.transaction(async client => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [webcamArchiveOwner + ":webcam:" + f.camera]);
        const sameSlot = await client.query("SELECT id FROM webcam_captures WHERE owner_id=$1 AND camera_id=$2 AND slot=$3", [webcamArchiveOwner, f.camera, f.slot]);
        const prior = await load(client,f.id);
        const merge = planWebcamMerge(prior,incoming,Boolean(sameSlot.rowCount));
        if (merge.result === "conflict" || merge.result === "exists") return merge.result;
        if (merge.result === "inserted")
          await persistWebcamFrame(client,f,Buffer.from(webcamBytes(incoming.image)),incoming.image.mime);
        for (const analysis of merge.analyses)
          if (!await saveAnalysis(client,analysis,f)) throw new CaptureAnalysisConflict();
        return merge.result;
      });
    } catch (error) {
      if (error instanceof CaptureAnalysisConflict || (error && typeof error === "object" && "code" in error && error.code === "23505"))
        return "conflict";
      throw error;
    }
  }
}
class CaptureAnalysisConflict extends Error {}
