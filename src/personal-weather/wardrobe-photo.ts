import { personalOwner } from "../storage/personal-scope.js";
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import { inspectImage } from "../webcams/images.js";
import { WardrobeError } from "./wardrobe.js";

import { stripPrivatePhotoMetadata, type WardrobePhotoType } from "./photo-metadata.js";
export type { WardrobePhotoType } from "./photo-metadata.js";
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function itemId(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) throw new WardrobeError("Choose a saved wardrobe item.");
  return value;
}
export function verifyWardrobePhoto(bytes: Buffer, mime: WardrobePhotoType) {
  try {
    return inspectImage(bytes, mime);
  } catch {
    throw new WardrobeError("Use a valid JPEG or PNG up to 3 MiB and 8 megapixels.");
  }
}
async function event(client: DatabaseClient, item: string, type: "saved" | "removed") {
  const id = randomUUID(),
    at = new Date().toISOString();
  await appendEvent(client, {
    id,
    type: "wardrobePhoto." + type,
    version: 1,
    aggregateId: id,
    aggregateSequence: 1,
    scope: { ownerId: personalOwner() },
    correlationId: item,
    occurredAt: at,
    recordedAt: at,
    payload: { itemId: item },
  });
}
export async function saveWardrobePhoto(db: Database, id: unknown, bytes: Buffer, mime: WardrobePhotoType) {
  const item = itemId(id),
    photo = verifyWardrobePhoto(bytes, mime);
  return db.transaction(async (client) => {
    const r = await client.query("SELECT id FROM personal_wardrobe_items WHERE id=$1 AND owner_id=$2 AND archived_at IS NULL FOR UPDATE", [
      item,
      personalOwner(),
    ]);
    if (!r.rows.length) throw new WardrobeError("Save the wardrobe item before adding its photo.", 404);
    await client.query(
      `INSERT INTO personal_wardrobe_photos(item_id,mime,bytes,sha256,width,height) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT(item_id) DO UPDATE SET mime=EXCLUDED.mime,bytes=EXCLUDED.bytes,sha256=EXCLUDED.sha256,width=EXCLUDED.width,height=EXCLUDED.height`,
      [item, photo.mime, photo.bytes, photo.sha256, photo.width, photo.height],
    );
    await event(client, item, "saved");
    return { hasPhoto: true };
  });
}
export async function readWardrobePhoto(db: Database, value: unknown) {
  if (typeof value !== "string" || !idPattern.test(value)) return null;
  const r = await db.pool.query<{ bytes: Buffer; mime: WardrobePhotoType }>(
    `SELECT p.bytes,p.mime FROM personal_wardrobe_photos p
      JOIN personal_wardrobe_items i ON i.id=p.item_id
      WHERE i.id=$1 AND i.owner_id=$2 AND i.archived_at IS NULL`,
    [value, personalOwner()],
  );
  const item = r.rows[0];
  return item ?? null;
}
export async function removeWardrobePhoto(db: Database, value: unknown) {
  const id = itemId(value);
  return db.transaction(async (client) => {
    const r = await client.query(
      `DELETE FROM personal_wardrobe_photos p USING personal_wardrobe_items i
      WHERE p.item_id=$1 AND i.id=p.item_id AND i.owner_id=$2`,
      [id, personalOwner()],
    );
    if (r.rowCount) await event(client, id, "removed");
    return { hasPhoto: false };
  });
}

export function stripWardrobePhotoMetadata(bytes: Buffer, mime: WardrobePhotoType): Buffer {
  try { return Buffer.from(stripPrivatePhotoMetadata(bytes, mime)); }
  catch (error) {
    if (error instanceof WardrobeError) throw error;
    throw new WardrobeError("Use a valid JPEG or PNG up to 3 MiB and 8 megapixels.");
  }
}
