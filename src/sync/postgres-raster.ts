import { persistRaster } from "../environment/imagery.js";
import type { Kind, Bounds } from "../environment/raster-domain.js";
import type { RadarMetadata } from "../environment/radar.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import { receiptPageSize, type Cursor } from "./archive-sync.js";
import { decodeRasterCopy, rasterArchiveOwner, rasterCopy, sameRasterReceipt,
  type RasterReceipt, type RasterSyncResult } from "./raster.js";

type Row = {
  id: string; product_id: string; label: string; credit: string; kind: Kind; valid_at: Date; issued_at: Date | null;
  retrieved_at: Date; west: number; south: number; east: number; north: number; source_kind: RasterReceipt["sourceKind"];
  radar_metadata: RadarMetadata | null; sha256: string; width: number; height: number; mime: "image/jpeg" | "image/png"; bytes: Buffer;
};

async function packet(client: DatabaseClient, id: string) {
  const { rows } = await client.query<Row>(
    "SELECT c.*, i.width, i.height, i.mime, i.bytes FROM raster_captures c JOIN webcam_images i USING (sha256) WHERE c.owner_id=$1 AND c.id=$2",
    [rasterArchiveOwner, id],
  );
  const row = rows[0];
  if (!row) return null;
  const bbox: Bounds = [row.west, row.south, row.east, row.north];
  const frame: RasterReceipt = {
    id: row.id, productId: row.product_id, label: row.label, credit: row.credit, kind: row.kind,
    validAt: row.valid_at.toISOString(), issuedAt: row.issued_at?.toISOString() ?? null,
    retrievedAt: row.retrieved_at.toISOString(), bbox, sourceKind: row.source_kind,
    ...(row.radar_metadata ? { radar: row.radar_metadata } : {}),
    sha256: row.sha256, width: row.width, height: row.height,
  };
  return { frame, bytes: row.bytes, mime: row.mime };
}

export class PostgresRasterSync {
  constructor(private readonly db: Database) {}
  reader = {
    list: async (after: Cursor) => {
      const { rows } = await this.db.pool.query<{ id: string }>(
        "SELECT id FROM raster_captures WHERE owner_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3",
        [rasterArchiveOwner, after, receiptPageSize + 1],
      );
      const ids = rows.slice(0, receiptPageSize).map(row => row.id);
      return { ids, after: rows.length > receiptPageSize ? ids.at(-1) ?? null : null };
    },
    read: async (id: string) => {
      const data = await packet(this.db.pool, id);
      return data ? rasterCopy(data.frame, data.bytes, data.mime) : null;
    },
  };

  async accept(value: unknown): Promise<RasterSyncResult | "invalid"> {
    let incoming;
    try { incoming = await decodeRasterCopy(value); } catch { return "invalid"; }
    const { frame, bytes, mime } = incoming;
    try {
      return await this.db.transaction(async client => {
        // Serialize receive of the same immutable ID; PostgreSQL also enforces content identity.
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["raster-sync:" + frame.id]);
        const old = await packet(client, frame.id);
        if (old) return sameRasterReceipt(old.frame, frame) ? "exists" : "conflict";
        const inserted = await persistRaster(client, frame, {
          bytes: Buffer.from(bytes), mime, sha256: frame.sha256, width: frame.width, height: frame.height,
        }, new Date().toISOString());
        if (inserted) return "inserted";
        const duplicate = await client.query(
          `SELECT 1 FROM raster_captures WHERE owner_id=$1 AND product_id=$2 AND kind=$3 AND valid_at=$4
          AND issued_at IS NOT DISTINCT FROM $5::timestamptz AND west=$6 AND south=$7 AND east=$8 AND north=$9 AND sha256=$10`,
          [rasterArchiveOwner, frame.productId, frame.kind, frame.validAt, frame.issuedAt, ...frame.bbox, frame.sha256],
        );
        if (duplicate.rowCount) return "exists";
        throw new RasterConflict(); // Roll back the otherwise unreachable bytes.
      });
    } catch (error) {
      if (error instanceof RasterConflict) return "conflict";
      throw error;
    }
  }
}
class RasterConflict extends Error {}
