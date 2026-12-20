/** Private archive for georeferenced weather and environmental images. */
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import type { WebcamImage } from "../webcams/images.js";
import { snapshotUrl } from "../webcams/source.js";
import type { RadarMetadata } from "./radar.js";
import { rasterDisplay, rasterFrameLimit, rasterId, rasterManifest, validateRasterCapture, validateRasterQuery,
  type Kind, type RasterMetadata, type RasterQuery } from "./raster-domain.js";

import { rasterArchiveOwner as owner, type RasterReceipt } from "../sync/raster.js";
export interface RasterFrame extends RasterMetadata {
  source: { kind: "https"; url: URL } | { kind: "file"; path: string };
}

export function rasterFrames(value: unknown, configPath: string): RasterFrame[] {
  return rasterManifest(value).map(({ metadata, file, url }) => {
    if (typeof file === "string" && file.trim() && url == null)
      return { ...metadata, source: { kind: "file", path: resolve(dirname(configPath), file) } };
    if (typeof url === "string" && file == null)
      return { ...metadata, source: { kind: "https", url: snapshotUrl(url) } };
    throw new Error("Choose exactly one file or HTTPS URL for each frame");
  });
}

export async function saveRaster(db: Database, frame: RasterFrame, image: WebcamImage, retrieved = new Date()): Promise<boolean> {
  return db.transaction(client => persistRaster(client, {
    ...frame, sourceKind: frame.source.kind, retrievedAt: retrieved.toISOString(), id: randomUUID(),
    width: image.width, height: image.height, sha256: image.sha256,
  }, image));
}

export async function persistRaster(client: DatabaseClient, frame: RasterReceipt, image: WebcamImage, recordedAt = frame.retrievedAt) {
  const { id, retrievedAt } = frame;
  validateRasterCapture(frame, image, retrievedAt);
  await client.query("INSERT INTO webcam_images(sha256,mime,bytes,width,height) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", [
    image.sha256,
    image.mime,
    image.bytes,
    image.width,
    image.height,
  ]);
  const result = await client.query(
    `INSERT INTO raster_captures(id,owner_id,product_id,label,credit,kind,valid_at,issued_at,retrieved_at,west,south,east,north,source_kind,sha256,radar_metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT DO NOTHING RETURNING id`,
    [
      id,
      owner,
      frame.productId,
      frame.label,
      frame.credit,
      frame.kind,
      frame.validAt,
      frame.issuedAt,
      retrievedAt,
      ...frame.bbox,
      frame.sourceKind,
      image.sha256,
      frame.radar ?? null,
    ],
  );
  if (!result.rows.length) return false;
  await appendEvent(client, {
    id: randomUUID(),
    type: "raster.captured",
    version: 1,
    aggregateId: id,
    aggregateSequence: 1,
    scope: { ownerId: owner },
    correlationId: id,
    recordedAt,
    occurredAt: frame.issuedAt ?? frame.validAt,
    payload: {
      captureId: id,
      productId: frame.productId,
      kind: frame.kind,
      validAt: frame.validAt,
      issuedAt: frame.issuedAt,
      sha256: image.sha256,
      ...(frame.radar ? { radar: frame.radar } : {}),
    },
  });
  return true;
}

export async function rasterDay(db: Database, query: RasterQuery) {
  validateRasterQuery(query);
  const result = await db.pool.query<{
    id: string;
    product_id: string;
    label: string;
    credit: string;
    kind: Kind;
    valid_at: Date;
    issued_at: Date | null;
    retrieved_at: Date;
    west: number;
    south: number;
    east: number;
    north: number;
    width: number;
    height: number;
    radar_metadata: RadarMetadata | null;
  }>(
    `SELECT c.id::text,c.product_id,c.label,c.credit,c.kind,c.valid_at,c.issued_at,c.retrieved_at,c.west,c.south,c.east,c.north,c.width,c.height,c.radar_metadata
       FROM raster_frame_catalog c
      WHERE c.owner_id=$1
        AND c.valid_at >= ($2::date::timestamp AT TIME ZONE $3)
        AND c.valid_at < (($2::date+1)::timestamp AT TIME ZONE $3)
        AND $4::double precision BETWEEN c.south AND c.north
        AND EXISTS (SELECT 1 FROM (VALUES ($5::double precision), (CASE WHEN abs($5::double precision)=180 THEN -$5::double precision ELSE $5::double precision END)) AS lon(x)
          WHERE (c.west < c.east AND lon.x BETWEEN c.west AND c.east)
             OR (c.west > c.east AND (lon.x >= c.west OR lon.x <= c.east)))
      ORDER BY c.valid_at, c.issued_at NULLS LAST, c.product_id, c.retrieved_at, c.id LIMIT $6`,
    [owner, query.date, query.timezone, query.latitude, query.longitude, rasterFrameLimit],
  );
  return result.rows.map(row => rasterDisplay({
    productId: row.product_id,
    label: row.label,
    credit: row.credit,
    kind: row.kind,
    validAt: row.valid_at.toISOString(),
    issuedAt: row.issued_at?.toISOString() ?? null,
    bbox: [row.west, row.south, row.east, row.north],
    ...(row.radar_metadata ? { radar: row.radar_metadata } : {}),
  }, { id: row.id, width: row.width, height: row.height, retrievedAt: row.retrieved_at.toISOString() }));
}

export async function readRaster(db: Database, id: string) {
  if (!rasterId.test(id)) return null;
  const result = await db.pool.query<{ mime: string; bytes: Buffer }>(
    "SELECT i.mime,i.bytes FROM raster_captures c JOIN webcam_images i USING (sha256) WHERE c.owner_id=$1 AND c.id=$2::uuid",
    [owner, id],
  );
  const image = result.rows[0];
  return image && (image.mime === "image/jpeg" || image.mime === "image/png") ? image : null;
}
