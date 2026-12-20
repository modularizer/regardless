/** Private scheduled prompts. Only an explicit completion advances recurrence. */
import { personalOwner } from "../storage/personal-scope.js";
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";

import {
  CheckinError, parseCheckin, parseFinishCheckin, checkinOutput, checkinMatches, checkCheckinDate,
  finishCheckinChange, type CheckinRow as Row,
} from "./checkins-domain.js";
export { CheckinError, nextCheckinDate, parseCheckinFromLocalTime } from "./checkins-domain.js";

async function event(client: DatabaseClient, row: Row, type: string, now: Date) {
  const owner = personalOwner();
  await appendEvent(client, {
    id: randomUUID(),
    type,
    version: 1,
    aggregateId: row.id,
    aggregateSequence: row.revision,
    scope: { ownerId: owner },
    correlationId: row.id,
    occurredAt: now.toISOString(),
    recordedAt: now.toISOString(),
    payload: { checkinId: row.id },
  });
}
export async function listCheckins(db: Database, now = new Date()) {
  const owner = personalOwner();
  const { rows } = await db.pool.query<Row>(
    "SELECT * FROM personal_checkins WHERE owner_id=$1 AND completed_at IS NULL ORDER BY due_at,id LIMIT 200",
    [owner],
  );
  return rows.map((row) => checkinOutput(row, now));
}
export async function saveCheckin(db: Database, input: unknown, now = new Date()) {
  const owner = personalOwner();
  const parsed = parseCheckin(input);
  const { id, label, dueAt, repeat, timezone } = parsed;
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":checkins"]);
    const previous = (await client.query<Row>("SELECT * FROM personal_checkins WHERE owner_id=$1 AND id=$2", [owner, id])).rows[0];
    if (previous) {
      checkinMatches(previous, parsed);
      return previous.completed_at ? null : checkinOutput(previous, now);
    }
    checkCheckinDate(dueAt, now);
    const count =
      (
        await client.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM personal_checkins WHERE owner_id=$1 AND completed_at IS NULL",
          [owner],
        )
      ).rows[0]?.count ?? 0;
    if (count >= 200) throw new CheckinError("Finish a check-in before adding another.", 409);
    const row = (
      await client.query<Row>(
        `INSERT INTO personal_checkins(owner_id,id,label,due_at,first_at,repeat,timezone)
      VALUES($1,$2,$3,$4,$4,$5,$6) RETURNING *`,
        [owner, id, label, dueAt, repeat, timezone],
      )
    ).rows[0];
    if (!row) throw new Error("Check-in not saved.");
    await event(client, row, "checkin.saved", now);
    return checkinOutput(row, now);
  });
}
export async function finishCheckin(db: Database, input: unknown, now = new Date()) {
  const owner = personalOwner();
  const { id, dueAt } = parseFinishCheckin(input);
  return db.transaction(async (client) => {
    const row = (await client.query<Row>("SELECT * FROM personal_checkins WHERE owner_id=$1 AND id=$2 FOR UPDATE", [owner, id])).rows[0];
    if (!row) throw new CheckinError("Check-in not found.", 404);
    if (row.completed_at) return null;
    const change = finishCheckinChange(row, dueAt, now);
    if (!change) return checkinOutput(row, now);
    const next = change.completed_at ? null : change.due_at;
    const result = (
      await client.query<Row>(
        `UPDATE personal_checkins SET due_at=COALESCE($3,due_at),
      completed_at=CASE WHEN $3::timestamptz IS NULL THEN $4::timestamptz ELSE NULL END,
      revision=revision+1 WHERE owner_id=$1 AND id=$2 RETURNING *`,
        [owner, id, next, now],
      )
    ).rows[0];
    if (!result) throw new Error("Check-in not completed.");
    await event(client, result, "checkin.finished", now);
    return result.completed_at ? null : checkinOutput(result, now);
  });
}
