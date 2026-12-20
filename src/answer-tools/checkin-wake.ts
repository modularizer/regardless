/** Durable due-checkin wakes. No completion, notification, or command execution. */
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { personalOwner } from "../storage/personal-scope.js";

const limit = 32;
export async function wakeDueCheckins(db: Database, now = new Date(), { household = false }: { household?: boolean } = {}) {
  const owner = personalOwner(),
    checkedAt = now.toISOString();
  const woke = await db.transaction(async (client) => {
    const scope = household ? "c.owner_id IN (SELECT id FROM household_profiles)" : "c.owner_id=$3";
    const due = (
      await client.query<{ id: string; due_at: Date; owner_id: string }>(
        `SELECT c.id,c.due_at,c.owner_id FROM personal_checkins c
      WHERE ${scope} AND c.completed_at IS NULL AND c.due_at<=$1
        AND NOT EXISTS (SELECT 1 FROM personal_checkin_wakes w
          WHERE w.owner_id=c.owner_id AND w.checkin_id=c.id AND w.due_at=c.due_at)
      ORDER BY c.due_at,c.id,c.owner_id LIMIT $2 FOR UPDATE OF c SKIP LOCKED`,
        household ? [checkedAt, limit] : [checkedAt, limit, owner],
      )
    ).rows;
    let count = 0;
    for (const checkin of due) {
      const ownerId = checkin.owner_id;
      // Recheck after acquiring the row lock: another worker can commit after our original statement snapshot.
      const existing = (
        await client.query("SELECT 1 FROM personal_checkin_wakes WHERE owner_id=$1 AND checkin_id=$2 AND due_at=$3", [
          ownerId,
          checkin.id,
          checkin.due_at,
        ])
      ).rows;
      if (existing.length) continue;
      const eventId = randomUUID();
      await appendEvent(client, {
        id: eventId,
        type: "checkin.due",
        version: 1,
        aggregateId: eventId,
        aggregateSequence: 1,
        scope: { ownerId },
        correlationId: checkin.id,
        occurredAt: checkin.due_at.toISOString(),
        recordedAt: checkedAt,
        payload: { checkinId: checkin.id },
      });
      await client.query("INSERT INTO personal_checkin_wakes(owner_id,checkin_id,due_at,woke_at,event_id) VALUES($1,$2,$3,$4,$5)", [
        ownerId,
        checkin.id,
        checkin.due_at,
        checkedAt,
        eventId,
      ]);
      count++;
    }
    return count;
  });
  return { checkedAt, woke, limit };
}
