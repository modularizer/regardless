/** Scoped Postgres adapter for private wardrobe sync. */
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import { requireHouseholdProfile } from "../storage/household.js";
import { receiptPageSize, type Cursor } from "./archive-sync.js";
import { copyWardrobe, decideWardrobe, decodeWardrobeCommand, wardrobeDigest, wardrobePhotoBytes, type WardrobeApply } from "./wardrobe.js";
import type { WardrobeItem } from "../personal-weather/wardrobe-domain.js";

const fields = 'id::text,label,garment,material,warmth,color,accent_color AS "accentColor",pattern,cut,notes';
type Photo = { mime: "image/png" | "image/jpeg"; bytes: Buffer };
async function read(database: DatabaseClient, owner: string, id: string, lock: boolean) {
  const row = (await database.query<WardrobeItem & { archived: boolean }>(
    `SELECT ${fields}, archived_at IS NOT NULL AS archived FROM personal_wardrobe_items WHERE owner_id=$1 AND id=$2${lock ? " FOR UPDATE" : ""}`,
    [owner,id],
  )).rows[0];
  if (!row) return { archive: false, copy: null };
  if (row.archived) return { archive: true, copy: null };
  const { archived: _archived, ...item } = row;
  const photo = (await database.query<Photo>(
    "SELECT mime,bytes FROM personal_wardrobe_photos WHERE item_id=$1" + (lock ? " FOR UPDATE" : ""), [id],
  )).rows[0];
  return { archive: false, copy: copyWardrobe(item, photo) };
}
export class PostgresWardrobeSync {
  constructor(private readonly db: Database, private readonly owner: string) {}
  reader = {
    list: (after: Cursor) => this.list(after),
    read: (id: string) => this.read(id),
  };
  private async list(after: Cursor) {
    await requireHouseholdProfile(this.db.pool, this.owner);
    const { rows } = await this.db.pool.query<{ id: string }>(
      "SELECT id FROM personal_wardrobe_items WHERE owner_id=$1 AND archived_at IS NULL AND ($2::uuid IS NULL OR id>$2::uuid) ORDER BY id LIMIT $3",
      [this.owner, after, receiptPageSize + 1],
    );
    const ids = rows.slice(0, receiptPageSize).map(row => row.id);
    return { ids, after: rows.length > receiptPageSize ? ids.at(-1) ?? null : null };
  }
  private async read(id: string) {
    return this.db.transaction(async client => {
      await requireHouseholdProfile(client, this.owner);
      return (await read(client, this.owner, id, true)).copy;
    });
  }
  async accept(input: unknown): Promise<WardrobeApply | "invalid"> {
    let command: ReturnType<typeof decodeWardrobeCommand>;
    try { command = decodeWardrobeCommand(input); } catch { return "invalid"; }
    const { copy, base } = command;
    const { item, photo } = copy;
    const incoming = await wardrobeDigest(copy);
    try {
      return await this.db.transaction(async client => {
        await requireHouseholdProfile(client, this.owner);
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [this.owner + ":wardrobe"]);
        const current = await read(client, this.owner, item.id, true);
        const decision = decideWardrobe(base, incoming, current.copy && await wardrobeDigest(current.copy), current.archive, Boolean(photo), Boolean(current.copy?.photo));
        if (decision !== "inserted" && decision !== "updated") return decision;
        if (decision === "inserted") {
          const count = (await client.query<{ total: number }>(
            "SELECT count(*)::int AS total FROM personal_wardrobe_items WHERE owner_id=$1 AND archived_at IS NULL", [this.owner],
          )).rows[0]?.total ?? 0;
          if (count >= 200) return "conflict";
        }
        const saved = await client.query(
          `INSERT INTO personal_wardrobe_items(id,owner_id,label,garment,material,warmth,color,accent_color,pattern,cut,notes)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
          ON CONFLICT (id) DO UPDATE SET label=EXCLUDED.label,garment=EXCLUDED.garment,material=EXCLUDED.material,
          warmth=EXCLUDED.warmth,color=EXCLUDED.color,accent_color=EXCLUDED.accent_color,pattern=EXCLUDED.pattern,
          cut=EXCLUDED.cut,notes=EXCLUDED.notes,updated_at=now()
          WHERE personal_wardrobe_items.owner_id=$2 AND personal_wardrobe_items.archived_at IS NULL
          RETURNING id`, [item.id, this.owner, item.label, item.garment, item.material, item.warmth, item.color, item.accentColor, item.pattern, item.cut, item.notes],
        );
        if (!saved.rowCount) return "conflict";
        if (photo && photo.base64 !== current.copy?.photo?.base64) {
          const { bytes, width, height } = wardrobePhotoBytes(photo);
          const hashed = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes));
          const sha256 = Buffer.from(hashed).toString("hex");
          await client.query(
            `INSERT INTO personal_wardrobe_photos(item_id,mime,bytes,sha256,width,height) VALUES ($1,$2,$3,$4,$5,$6)
            ON CONFLICT(item_id) DO UPDATE SET mime=EXCLUDED.mime,bytes=EXCLUDED.bytes,sha256=EXCLUDED.sha256,width=EXCLUDED.width,height=EXCLUDED.height`,
            [item.id, photo.mime, Buffer.from(bytes), sha256, width, height],
          );
        }
        const id = randomUUID(), at = new Date().toISOString();
        await appendEvent(client, { id, type: "wardrobeItem.saved", version: 1, aggregateId: id, aggregateSequence: 1,
          scope: { ownerId: this.owner }, correlationId: item.id, occurredAt: at, recordedAt: at, payload: { itemId: item.id } });
        return decision;
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "23505") return "conflict";
      throw error;
    }
  }
}
