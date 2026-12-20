import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { wakeDueCheckins } from "./checkin-wake.js";
import { finishCheckin } from "./checkins.js";

it.skipIf(!process.env.RASTER_TEST_DATABASE_URL)(
  "wakes overdue rows once across workers; never wakes completed, future or another owner's rows",
  async () => {
    const db = new Database(process.env.RASTER_TEST_DATABASE_URL ?? "");
    const owner = "self-hosted",
      now = new Date("2000-01-04T01:00:00.000Z"),
      due = "2000-01-01T00:00:00.000Z";
    const ids = { due: randomUUID(), future: randomUUID(), completed: randomUUID(), other: randomUUID() };
    async function fixture(id: string, due: string, operator = owner, completed: string | null = null, repeat: string | null = null) {
      await db.pool.query(
        `INSERT INTO personal_checkins(owner_id,id,label,due_at,first_at,repeat,timezone,completed_at)
      VALUES($1,$2,'Private label',$3,$3,$4,'UTC',$5)`,
        [operator, id, due, repeat, completed],
      );
    }
    try {
      await fixture(ids.due, due, owner, null, "daily");
      await fixture(ids.future, "2000-01-05T00:00:00.000Z");
      await fixture(ids.completed, due, owner, due);
      await fixture(ids.other, due, "other-owner");
      const workers = await Promise.all(Array.from({ length: 6 }, () => wakeDueCheckins(db, now)));
      expect(workers.reduce((sum, r) => sum + r.woke, 0)).toBe(1);
      expect(await wakeDueCheckins(db, now)).toMatchObject({ woke: 0 });
      const receipts = () =>
        db.pool.query(
          `SELECT d.owner_id,d.event_type,d.payload, (o.event_id IS NOT NULL) AS durable
      FROM personal_checkin_wakes w JOIN domain_events d USING(event_id) JOIN event_outbox o USING(event_id)
      WHERE w.checkin_id=ANY($1::uuid[])`,
          [Object.values(ids)],
        );
      expect((await receipts()).rows).toEqual([
        { owner_id: owner, event_type: "checkin.due", payload: { checkinId: ids.due }, durable: true },
      ]);
      expect((await db.pool.query("SELECT due_at,completed_at FROM personal_checkins WHERE id=$1", [ids.due])).rows[0]).toEqual({
        due_at: new Date(due),
        completed_at: null,
      });
      const next = await finishCheckin(db, { id: ids.due, dueAt: due }, now);
      expect(next?.dueAt).toBe("2000-01-05T00:00:00.000Z");
      await db.pool.query("DELETE FROM personal_checkins WHERE id=$1", [ids.future]);
      expect(await wakeDueCheckins(db, new Date("2000-01-05T01:00:00.000Z"))).toMatchObject({ woke: 1 });
      expect((await receipts()).rows).toHaveLength(2);
    } finally {
      await db.pool.query("DELETE FROM personal_checkins WHERE id=ANY($1::uuid[])", [Object.values(ids)]);
      await db.close();
    }
  },
);
