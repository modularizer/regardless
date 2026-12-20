/** Private, owner-reported sightings kept distinct from all aurora forecast products. */
import { personalOwner } from "../storage/personal-scope.js";
import { randomUUID } from "node:crypto";
import { locationKey } from "../archive/snapshots.js";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { AuroraObservationError, auroraObservationPageSize as maxPage, parseAuroraObservation, parseAuroraObservationQuery,
  publicAuroraObservation, type Brightness, type Direction, type Sighting } from "./observation-domain.js";
export { AuroraObservationError, parseAuroraObservation } from "./observation-domain.js";

interface Row {
  id: string;
  latitude: number;
  longitude: number;
  timezone: string;
  observed_at: Date;
  recorded_at: Date;
  notes: string;
  sighting: Sighting;
  direction: Direction | null;
  brightness: Brightness | null;
}
function publicRecord(row: Row) {
  return publicAuroraObservation({ id: row.id, sighting: row.sighting, observedAt: row.observed_at.toISOString(),
    recordedAt: row.recorded_at.toISOString(), notes: row.notes, direction: row.direction, brightness: row.brightness });
}

/** Replay the exact request without writing duplicate events, but never overwrite an existing sighting. */
export async function saveAuroraObservation(db: Database, input: unknown) {
  const owner = personalOwner();
  const entry = parseAuroraObservation(input);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":aurora:" + entry.id]);
    const existing = (await client.query<Row>(`SELECT * FROM personal_aurora_observations WHERE owner_id=$1 AND id=$2`, [owner, entry.id]))
      .rows[0];
    if (existing) {
      if (
        existing.observed_at.toISOString() !== entry.observedAt ||
        existing.sighting !== entry.sighting ||
        existing.latitude !== entry.latitude ||
        existing.longitude !== entry.longitude ||
        existing.timezone !== entry.timezone ||
        existing.notes !== entry.notes ||
        existing.direction !== entry.direction ||
        existing.brightness !== entry.brightness
      ) {
        throw new AuroraObservationError("This observation ID is already used for a different report.", 409);
      }
      return publicRecord(existing);
    }
    const stored = (
      await client.query<Row>(
        `INSERT INTO personal_aurora_observations
      (id,owner_id,location_key,latitude,longitude,timezone,observed_at,sighting,notes,direction,brightness,recorded_at)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,t.now
      FROM (SELECT clock_timestamp() AS now) t WHERE $7::timestamptz<=t.now
      RETURNING *`,
        [
          entry.id,
          owner,
          locationKey(entry),
          entry.latitude,
          entry.longitude,
          entry.timezone,
          entry.observedAt,
          entry.sighting,
          entry.notes,
          entry.direction,
          entry.brightness,
        ],
      )
    ).rows[0];
    if (!stored) throw new AuroraObservationError("An observation can’t be dated in the future.");
    const recordedAt = stored.recorded_at.toISOString();
    await appendEvent(client, {
      id: randomUUID(),
      type: "auroraObservation.recorded",
      version: 1,
      aggregateId: entry.id,
      aggregateSequence: 1,
      scope: { ownerId: owner },
      correlationId: entry.id,
      occurredAt: recordedAt,
      recordedAt,
      payload: { observationId: entry.id },
    });
    return publicRecord(stored);
  });
}

/** Select by the viewer's requested local civil day, including 23- and 25-hour days. */
export async function listAuroraObservations(db: Database, query: unknown) {
  const owner = personalOwner();
  const where = parseAuroraObservationQuery(query);
  const { date } = where;
  const { rows } = await db.pool.query<Row>(
    `SELECT * FROM personal_aurora_observations
    WHERE owner_id=$1 AND location_key=$2
    AND observed_at>=($3::date::timestamp AT TIME ZONE $4)
    AND observed_at<(($3::date+1)::timestamp AT TIME ZONE $4)
    ORDER BY observed_at DESC,recorded_at DESC,id LIMIT $5`,
    [owner, locationKey(where), date, where.timezone, maxPage + 1],
  );
  return { observations: rows.slice(0, maxPage).map(publicRecord), truncated: rows.length > maxPage };
}
