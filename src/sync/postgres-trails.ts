import { randomUUID } from "node:crypto";
import type { Database, DatabaseClient } from "../storage/database.js";
import { requireHouseholdProfile } from "../storage/household.js";
import { appendEvent } from "../events/postgres.js";
import { persistSportsReport } from "../sports/store.js";
import type { Report } from "../sports/store-domain.js";
import { inspectImage } from "../webcams/images.js";
import { receiptPageSize, type Cursor } from "./archive-sync.js";
import { compareTrailReplica, decodeTrailReplica, encodeTrailPhoto, trailPhotoBytes, type TrailReplica } from "./trails.js";

export class PostgresTrailSync {
  constructor(private readonly db: Database, private readonly owner: string) {}
  reader = {
    list: async (after: Cursor) => {
      await requireHouseholdProfile(this.db.pool, this.owner);
      const { rows } = await this.db.pool.query<{ id: string }>(
        "SELECT id FROM sports_reports WHERE owner_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3",
        [this.owner, after, receiptPageSize + 1],
      );
      const ids = rows.slice(0, receiptPageSize).map(row => row.id);
      return { ids, after: rows.length > receiptPageSize ? ids.at(-1) ?? null : null };
    },
    read: async (id: string) => {
      await requireHouseholdProfile(this.db.pool, this.owner);
      const copy = await this.read(this.db.pool, id);
      return copy ? { version: 1, ...copy } : null;
    },
  };
  private async read(client: DatabaseClient, id: string, locked = false): Promise<TrailReplica | null> {
    const { rows } = await client.query<{ payload: Report; recorded_at: Date; mime: "image/jpeg" | "image/png" | null; bytes: Buffer | null }>(
      `SELECT r.payload,r.recorded_at,p.mime,p.bytes FROM sports_reports r LEFT JOIN sports_report_photos p
       ON p.owner_id=r.owner_id AND p.report_id=r.id WHERE r.owner_id=$1 AND r.id=$2 ${locked ? "FOR UPDATE OF r" : ""}`,
      [this.owner, id],
    );
    const row = rows[0];
    return row ? { report: row.payload, recordedAt: row.recorded_at.toISOString(),
      ...(row.bytes && row.mime ? { photo: encodeTrailPhoto(row.bytes, row.mime) } : {}) } : null;
  }
  async accept(raw: unknown) {
    let incoming: TrailReplica;
    try { incoming = decodeTrailReplica(raw); } catch { return "invalid"; }
    const id = incoming.report.id;
    return this.db.transaction(async client => {
      await requireHouseholdProfile(client, this.owner);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [this.owner + ":sports:" + id]);
      const decision = compareTrailReplica(await this.read(client, id, true), incoming);
      if (decision === "exists" || decision === "conflict") return decision;
      if (decision === "inserted") await persistSportsReport(client, this.owner, incoming.report, incoming.recordedAt);
      if (incoming.photo) {
        const image = inspectImage(Buffer.from(trailPhotoBytes(incoming.photo)), incoming.photo.mime);
        await client.query(`INSERT INTO sports_report_photos(owner_id,report_id,mime,bytes,sha256,width,height)
          VALUES($1,$2,$3,$4,$5,$6,$7)`, [this.owner, id, image.mime, image.bytes, image.sha256, image.width, image.height]);
        const now = new Date().toISOString();
        await appendEvent(client, { id: randomUUID(), type: "sports.photo.saved", version: 1, aggregateId: randomUUID(), aggregateSequence: 1,
          scope: { ownerId: this.owner }, correlationId: id, occurredAt: now, recordedAt: now, payload: { reportId: id } });
      }
      return decision;
    });
  }
}
