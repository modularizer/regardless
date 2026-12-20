/** Private photo evidence linked to a saved trail report; retain pixels, not embedded GPS or EXIF. */
import { personalOwner } from "../storage/personal-scope.js";
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import { stripWardrobePhotoMetadata, type WardrobePhotoType } from "../personal-weather/wardrobe-photo.js";
import type { Database } from "../storage/database.js";
import { inspectImage } from "../webcams/images.js";
import { SportsReportError } from "./store.js";

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export async function saveSportsPhoto(db: Database, id: unknown, bytes: Buffer, mime: WardrobePhotoType) {
  if (typeof id !== "string" || !idPattern.test(id)) throw new SportsReportError("Choose a saved trail report.");
  let photo: ReturnType<typeof inspectImage>;
  try {
    photo = inspectImage(stripWardrobePhotoMetadata(bytes, mime), mime);
  } catch {
    throw new SportsReportError("Choose a valid JPEG or PNG photo under 3 MiB.");
  }
  return db.transaction(async (client) => {
    const report = await client.query("SELECT id FROM sports_reports WHERE id=$1 AND owner_id=$2 FOR UPDATE", [id, personalOwner()]);
    if (!report.rowCount) throw new SportsReportError("Save the trail report before adding its photo.", 404);
    const existing = (
      await client.query<{ sha256: string }>("SELECT sha256 FROM sports_report_photos WHERE report_id=$1 AND owner_id=$2", [
        id,
        personalOwner(),
      ])
    ).rows[0];
    if (existing) {
      if (existing.sha256 !== photo.sha256) throw new SportsReportError("This report already has an archived photo.", 409);
      return { hasPhoto: true };
    }
    await client.query(
      `INSERT INTO sports_report_photos(owner_id,report_id,mime,bytes,sha256,width,height)
      VALUES($7,$1,$2,$3,$4,$5,$6)`,
      [id, photo.mime, photo.bytes, photo.sha256, photo.width, photo.height, personalOwner()],
    );
    const eventId = randomUUID(),
      at = new Date().toISOString();
    await appendEvent(client, {
      id: eventId,
      type: "sports.photo.saved",
      version: 1,
      aggregateId: eventId,
      aggregateSequence: 1,
      scope: { ownerId: personalOwner() },
      correlationId: id,
      occurredAt: at,
      recordedAt: at,
      payload: { reportId: id },
    });
    return { hasPhoto: true };
  });
}

export async function readSportsPhoto(db: Database, value: unknown) {
  if (typeof value !== "string" || !idPattern.test(value)) return null;
  return (
    (
      await db.pool.query<{ bytes: Buffer; mime: WardrobePhotoType }>(
        `SELECT p.bytes,p.mime FROM sports_report_photos p
    JOIN sports_reports r ON r.id=p.report_id AND r.owner_id=p.owner_id WHERE r.id=$1 AND r.owner_id=$2`,
        [value, personalOwner()],
      )
    ).rows[0] ?? null
  );
}
export async function hasSportsPhoto(db: Database, id: string) {
  const r = await db.pool.query(
    `SELECT 1 FROM sports_report_photos p JOIN sports_reports r ON r.id=p.report_id AND r.owner_id=p.owner_id
    WHERE r.id=$1 AND r.owner_id=$2`,
    [id, personalOwner()],
  );
  return Boolean(r.rowCount);
}
