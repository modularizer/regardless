/** Owner-local metric definitions and immutable, unit-preserving reading snapshots. */
import { personalOwner } from "../storage/personal-scope.js";
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";

import { CustomMetricError, parseCustomMetricDefinition, maxDefinitions, snapshotCustomMetrics, type CustomMetricDefinition, type CustomMetricReading, type CustomMetricSnapshot } from "./custom-metrics-domain.js";
export { CustomMetricError, parseCustomMetricDefinition, parseCustomMetricReadings, type CustomMetricDefinition, type CustomMetricReading, type CustomMetricSnapshot } from "./custom-metrics-domain.js";

export async function listCustomMetrics(db: Database): Promise<CustomMetricDefinition[]> {
  const owner = personalOwner();
  return (
    await db.pool.query<CustomMetricDefinition>(
      `SELECT id::text,label,unit,description
    FROM personal_custom_metrics WHERE owner_id=$1 ORDER BY lower(label),lower(unit),id LIMIT $2`,
      [owner, maxDefinitions],
    )
  ).rows;
}

/** Units are permanent; create a distinct metric rather than reinterpret existing numbers. */
export async function saveCustomMetric(db: Database, input: unknown): Promise<CustomMetricDefinition> {
  const owner = personalOwner();
  const definition = parseCustomMetricDefinition(input);
  const { id, label, unit, description } = definition;
  try {
    return await db.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":custom-metrics"]);
      const existing = (
        await client.query<CustomMetricDefinition>(
          `SELECT id::text,label,unit,description
        FROM personal_custom_metrics WHERE owner_id=$1 AND id=$2 FOR UPDATE`,
          [owner, id],
        )
      ).rows[0];
      if (existing) {
        if (existing.unit !== unit)
          throw new CustomMetricError("A metric’s unit can’t change. Create another metric for a different unit.", 409);
        if (existing.label === label && existing.description === description) return existing;
        await client.query("UPDATE personal_custom_metrics SET label=$3,description=$4 WHERE owner_id=$1 AND id=$2", [
          owner,
          id,
          label,
          description,
        ]);
      } else {
        const total = (
          await client.query<{ count: number }>("SELECT count(*)::int AS count FROM personal_custom_metrics WHERE owner_id=$1", [owner])
        ).rows[0];
        if (!total || total.count >= maxDefinitions) throw new CustomMetricError("Your catalog already has 200 custom metrics.", 409);
        await client.query("INSERT INTO personal_custom_metrics (owner_id,id,label,unit,description) VALUES ($1,$2,$3,$4,$5)", [
          owner,
          id,
          label,
          unit,
          description,
        ]);
      }
      const eventId = randomUUID(),
        now = new Date().toISOString();
      await appendEvent(client, {
        id: eventId,
        type: "customMetric.saved",
        version: 1,
        aggregateId: eventId,
        aggregateSequence: 1,
        scope: { ownerId: owner },
        correlationId: id,
        occurredAt: now,
        recordedAt: now,
        payload: { metricId: id },
      });
      return definition;
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505") {
      throw new CustomMetricError("A metric with this name and unit already exists.", 409);
    }
    throw error;
  }
}

/** Resolve only owner-local catalog definitions and take the snapshot inside the entry transaction. */
export async function resolveCustomMetrics(
  client: DatabaseClient,
  readings: readonly CustomMetricReading[],
): Promise<CustomMetricSnapshot[]> {
  const owner = personalOwner();
  if (!readings.length) return [];
  const { rows } = await client.query<Pick<CustomMetricDefinition, "id" | "label" | "unit">>(
    `SELECT id::text,label,unit
    FROM personal_custom_metrics WHERE owner_id=$1 AND id=ANY($2::uuid[]) FOR SHARE`,
    [owner, readings.map(({ id }) => id)],
  );
  return snapshotCustomMetrics(rows, readings);
}
