/** Transactional outbox writer and owner-scoped replay. No background polling. */
import type { DatabaseClient } from "../storage/database.js";
import { assertEventEnvelope, type EventEnvelope } from "./contracts.js";

export async function appendEvent(client: DatabaseClient, event: EventEnvelope): Promise<void> {
  assertEventEnvelope(event);
  await client.query(
    `INSERT INTO domain_events
      (event_id,event_type,schema_version,aggregate_id,aggregate_sequence,owner_id,correlation_id,causation_id,occurred_at,recorded_at,payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
    [
      event.id,
      event.type,
      event.version,
      event.aggregateId,
      event.aggregateSequence,
      event.scope.ownerId,
      event.correlationId,
      event.causationId ?? null,
      event.occurredAt,
      event.recordedAt,
      JSON.stringify(event.payload),
    ],
  );
  await client.query("INSERT INTO event_outbox(event_id) VALUES ($1)", [event.id]);
  // LISTEN/NOTIFY is only a wake-up hint; durable consumers replay from domain_events.
  await client.query("SELECT pg_notify('regardless_events', $1)", [event.id]);
}

export interface StoredEvent {
  readonly offset: string;
  readonly event: EventEnvelope;
}

/** Cursor is a database event offset, not an array index or a timestamp. */
export async function replayEvents(
  client: DatabaseClient,
  ownerId: string,
  afterOffset: string,
  limit = 100,
): Promise<readonly StoredEvent[]> {
  if (!ownerId) throw new Error("Owner required");
  if (!/^(0|[1-9][0-9]*)$/.test(afterOffset)) throw new Error("Invalid event cursor");
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("Invalid replay limit");
  const result = await client.query<{
    offset_id: string;
    event_id: string;
    event_type: string;
    schema_version: number;
    aggregate_id: string;
    aggregate_sequence: string;
    owner_id: string;
    correlation_id: string;
    causation_id: string | null;
    occurred_at: Date;
    recorded_at: Date;
    payload: unknown;
  }>(
    `SELECT offset_id::text,event_id::text,event_type,schema_version,aggregate_id,
      aggregate_sequence::text,owner_id,correlation_id,causation_id,
      occurred_at,recorded_at,payload
     FROM domain_events WHERE owner_id=$1 AND offset_id>$2::bigint
     ORDER BY offset_id LIMIT $3`,
    [ownerId, afterOffset, limit],
  );
  return result.rows.map((row) => ({
    offset: row.offset_id,
    event: {
      id: row.event_id,
      type: row.event_type,
      version: row.schema_version,
      aggregateId: row.aggregate_id,
      aggregateSequence: Number(row.aggregate_sequence),
      scope: { ownerId: row.owner_id },
      correlationId: row.correlation_id,
      ...(row.causation_id === null ? {} : { causationId: row.causation_id }),
      occurredAt: row.occurred_at.toISOString(),
      recordedAt: row.recorded_at.toISOString(),
      payload: row.payload,
    },
  }));
}
