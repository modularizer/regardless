import { personalOwner } from "../storage/personal-scope.js";
/** Owner-local wardrobe and immutable references from weather observations. */
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";

import { parseWardrobeItem, snapshotWardrobe, wardrobeItemId, WardrobeError, type WardrobeItem as Item, type WardrobeRef, type WardrobeSnapshot } from "./wardrobe-domain.js";
export { WardrobeError, wardrobeRefs, type Garment, type WardrobeRef, type WardrobeSnapshot } from "./wardrobe-domain.js";

export async function resolveWardrobe(client: DatabaseClient, refs: WardrobeRef[]): Promise<WardrobeSnapshot[]> {
  const owner = personalOwner();
  if (!refs.length) return [];
  const r = await client.query<Item>(
    'SELECT id::text,label,garment,material,warmth,color,accent_color AS "accentColor",pattern,cut,notes FROM personal_wardrobe_items WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND archived_at IS NULL FOR SHARE',
    [owner, refs.map((x) => x.id)],
  );
  return snapshotWardrobe(r.rows, refs);
}
export async function listWardrobe(db: Database) {
  const owner = personalOwner();
  return (
    await db.pool.query<Item & { hasPhoto: boolean }>(
      `SELECT i.id::text,i.label,i.garment,i.material,i.warmth,i.color,i.accent_color AS "accentColor",i.pattern,i.cut,i.notes,
   EXISTS(SELECT 1 FROM personal_wardrobe_photos p WHERE p.item_id=i.id) AS "hasPhoto"
   FROM personal_wardrobe_items i WHERE i.owner_id=$1 AND i.archived_at IS NULL ORDER BY i.garment,lower(i.label),i.id LIMIT 200`,
      [owner],
    )
  ).rows;
}
async function journal(client: DatabaseClient, id: string, type: "saved" | "removed") {
  const owner = personalOwner();
  const eventId = randomUUID(),
    now = new Date().toISOString();
  await appendEvent(client, {
    id: eventId,
    type: "wardrobeItem." + type,
    version: 1,
    aggregateId: eventId,
    aggregateSequence: 1,
    scope: { ownerId: owner },
    correlationId: id,
    occurredAt: now,
    recordedAt: now,
    payload: { itemId: id },
  });
}
export async function saveWardrobeItem(db: Database, input: unknown) {
  const owner = personalOwner();
  const { id, label, garment, material, warmth, color, accentColor, pattern, cut, notes } = parseWardrobeItem(input);
  try {
    return await db.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":wardrobe"]);
      const active = await client.query("SELECT 1 FROM personal_wardrobe_items WHERE owner_id=$1 AND id=$2 AND archived_at IS NULL", [
        owner,
        id,
      ]);
      if (!active.rows.length) {
        const total = await client.query<{ size: number }>(
          "SELECT count(*)::int AS size FROM personal_wardrobe_items WHERE owner_id=$1 AND archived_at IS NULL",
          [owner],
        );
        if ((total.rows[0]?.size ?? 0) >= 200) throw new WardrobeError("Your wardrobe has 200 items. Archive an item first.", 409);
      }
      const r = await client.query<Item>(
        `INSERT INTO personal_wardrobe_items(id,owner_id,label,garment,material,warmth,color,accent_color,pattern,cut,notes)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label,garment=EXCLUDED.garment,
          material=EXCLUDED.material,warmth=EXCLUDED.warmth,color=EXCLUDED.color,accent_color=EXCLUDED.accent_color,pattern=EXCLUDED.pattern,cut=EXCLUDED.cut,notes=EXCLUDED.notes,archived_at=NULL,updated_at=now()
        WHERE personal_wardrobe_items.owner_id=$2 RETURNING id::text,label,garment,material,warmth,color,accent_color AS "accentColor",pattern,cut,notes`,
        [
          id,
          owner,
          label.trim(),
          garment,
          material.trim(),
          warmth,
          typeof color === "string" ? color.toLowerCase() : null,
          typeof accentColor === "string" ? accentColor.toLowerCase() : null,
          pattern,
          cut,
          notes.trim(),
        ],
      );
      const item = r.rows[0];
      if (!item) throw new WardrobeError("Couldn’t save that wardrobe item.", 409);
      const attached = await client.query("SELECT 1 FROM personal_wardrobe_photos WHERE item_id=$1", [id]);
      await journal(client, id, "saved");
      return { ...item, hasPhoto: Boolean(attached.rows.length) };
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505")
      throw new WardrobeError("That garment name is already in your wardrobe.", 409);
    throw error;
  }
}
export async function removeWardrobeItem(db: Database, input: unknown) {
  const owner = personalOwner();
  const id = wardrobeItemId(input);
  return db.transaction(async (client) => {
    const r = await client.query(
      `UPDATE personal_wardrobe_items SET archived_at=now(),updated_at=now()
      WHERE owner_id=$1 AND id=$2 AND archived_at IS NULL`,
      [owner, id],
    );
    if (r.rowCount) {
      await client.query("DELETE FROM personal_wardrobe_photos WHERE item_id=$1", [id]);
      await journal(client, id, "removed");
    }
    return { removed: Boolean(r.rowCount) };
  });
}
