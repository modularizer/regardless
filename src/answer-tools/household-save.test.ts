import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { listHouseholdProfiles, saveHouseholdProfile } from "../storage/household.js";
import { saveHouseholdObservations } from "./household-save.js";

const dbUrl = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!dbUrl)("reviewed household saves", () => {
  it("keeps existing records on Me, and atomically records and retries attributed outfits", async () => {
    const db = new Database(dbUrl ?? "");
    const name = "Field test " + randomUUID().slice(0, 8);
    try {
      expect((await listHouseholdProfiles(db))[0]).toMatchObject({ id: "self-hosted", relationship: "self" });
      const profile = await saveHouseholdProfile(db, { name, relationship: "partner" });
      await expect(saveHouseholdProfile(db, { name: name.toUpperCase() })).rejects.toMatchObject({ status: 409 });
      const me = { id: randomUUID(), profileId: "self-hosted", notes: "Clear morning", clothing: "Fleece" };
      const other = { id: randomUUID(), profileId: profile.id, notes: "Clear morning", clothing: "Rain shell" };
      const context = { latitude: 44.08, longitude: -121.3, timezone: "America/Los_Angeles", localTime: "2025-11-09T10:00" };
      await expect(
        saveHouseholdObservations(db, { ...context, entries: [me, { ...other, profileId: randomUUID() }] }),
      ).rejects.toMatchObject({ status: 404 });
      expect((await db.pool.query("SELECT 1 FROM personal_weather_entries WHERE id=$1", [me.id])).rowCount).toBe(0);
      await expect(
        saveHouseholdObservations(db, { ...context, entries: [me, { ...other, profileId: me.profileId }] }),
      ).rejects.toMatchObject({ status: 400 });
      const input = { ...context, entries: [me, other] };
      const first = await saveHouseholdObservations(db, input);
      const again = await saveHouseholdObservations(db, input);
      expect(first.observations.map((item) => [item.profileId, item.observation.clothing])).toEqual([
        ["self-hosted", "Fleece"],
        [profile.id, "Rain shell"],
      ]);
      expect(again).toEqual(first);
      expect((await db.pool.query("SELECT 1 FROM domain_events WHERE correlation_id=ANY($1::text[])", [[me.id, other.id]])).rowCount).toBe(
        2,
      );
    } finally {
      await db.close();
    }
  });
});
