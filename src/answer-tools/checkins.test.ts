import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { Database } from "../storage/database.js";
import { nextCheckinDate, saveCheckin, listCheckins, finishCheckin } from "./checkins.js";
describe("calendar recurrence", () => {
  it("keeps local time across DST and moves nonexistent time forward one hour", () => {
    const first = new Date("2026-03-07T10:30:00Z");
    expect(nextCheckinDate(first, first, "daily", "America/Los_Angeles").toISOString()).toBe("2026-03-08T10:30:00.000Z");
    expect(nextCheckinDate(first, new Date("2026-03-08T11:00:00Z"), "daily", "America/Los_Angeles").toISOString()).toBe(
      "2026-03-09T09:30:00.000Z",
    );
  });
});
describe.skipIf(!process.env.RASTER_TEST_DATABASE_URL)("private check-ins in PostgreSQL", () => {
  it("retains a late recurring prompt; advances exactly once after explicit acknowledgement", async () => {
    const db = new Database(process.env.RASTER_TEST_DATABASE_URL ?? "");
    const id = randomUUID(),
      now = new Date("2026-03-01T20:00:00Z"),
      dueAt = "2026-03-07T10:30:00.000Z";
    const data = { id, dueAt, repeat: "daily", label: "Record the snow", timezone: "America/Los_Angeles" };
    try {
      expect(await saveCheckin(db, data, now)).toMatchObject({ status: "upcoming", dueAt });
      const late = new Date("2026-03-08T11:00:00Z");
      expect((await listCheckins(db, late)).find((x) => x.id === id)).toMatchObject({ status: "due", dueAt });
      const [saved, retry] = await Promise.all([finishCheckin(db, { id, dueAt }, late), finishCheckin(db, { id, dueAt }, late)]);
      expect(saved).toEqual(retry);
      expect(saved?.dueAt).toBe("2026-03-09T09:30:00.000Z");
      expect((await db.pool.query("SELECT payload FROM domain_events WHERE aggregate_id=$1", [id])).rows).toEqual([
        { payload: { checkinId: id } },
        { payload: { checkinId: id } },
      ]);
    } finally {
      await db.close();
    }
  });
});
