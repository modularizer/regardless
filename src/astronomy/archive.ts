/** Explicit private archive; viewing or calculating a day never persists it. */
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import {
  AstronomyInputError,
  calculateAstronomyDay,
  normalizeAstronomyQuery,
  validAstronomyDate,
  type AstronomyDay,
  type AstronomyQuery,
} from "./day.js";

const ownerId = "self-hosted";
type Row = { id: string; saved_at: Date; day: AstronomyDay };
const output = (row: Row) => ({ id: row.id, savedAt: row.saved_at.toISOString(), day: row.day });

export async function saveAstronomyDay(db: Database, q: AstronomyQuery) {
  const day = calculateAstronomyDay(q);
  const key = [ownerId, day.latitude, day.longitude, day.timezone, day.date, day.algorithmVersion];
  return db.transaction(async (client) => {
    const id = randomUUID();
    const { rows } = await client.query<Row>(
      `INSERT INTO personal_astronomy_days
      (owner_id,latitude,longitude,timezone,civil_date,algorithm_version,id,day)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT DO NOTHING RETURNING id,saved_at,day`,
      [...key, id, JSON.stringify(day)],
    );
    if (rows[0]) {
      const savedAt = rows[0].saved_at.toISOString();
      await appendEvent(client, {
        id: randomUUID(),
        type: "astronomy.day.saved",
        version: 1,
        aggregateId: id,
        aggregateSequence: 1,
        scope: { ownerId },
        correlationId: id,
        occurredAt: savedAt,
        recordedAt: savedAt,
        payload: { astronomyId: id, algorithmVersion: day.algorithmVersion },
      });
      return output(rows[0]);
    }
    const existing = (
      await client.query<Row>(
        `SELECT id,saved_at,day FROM personal_astronomy_days
      WHERE owner_id=$1 AND latitude=$2 AND longitude=$3 AND timezone=$4 AND civil_date=$5 AND algorithm_version=$6`,
        key,
      )
    ).rows[0];
    if (!existing) throw new Error("Could not read the saved ephemeris.");
    return output(existing);
  });
}

export async function listAstronomyDays(db: Database, q: Omit<AstronomyQuery, "date"> & { startDate: string; endDate: string }) {
  const selected = normalizeAstronomyQuery({ ...q, date: q.startDate });
  if (
    typeof q.endDate !== "string" ||
    !validAstronomyDate(q.endDate) ||
    q.endDate < q.startDate ||
    Date.parse(q.endDate) - Date.parse(q.startDate) > 365 * 86_400_000
  ) {
    throw new AstronomyInputError("Choose up to 366 days in the saved astronomy date range.");
  }
  const { rows } = await db.pool.query<Row>(
    `SELECT id,saved_at,day FROM personal_astronomy_days
    WHERE owner_id=$1 AND latitude=$2 AND longitude=$3 AND timezone=$4 AND civil_date BETWEEN $5 AND $6
    ORDER BY civil_date DESC,saved_at DESC,id DESC LIMIT 367`,
    [ownerId, selected.latitude, selected.longitude, selected.timezone, selected.date, q.endDate],
  );
  return { entries: rows.slice(0, 366).map(output), truncated: rows.length > 366 };
}
