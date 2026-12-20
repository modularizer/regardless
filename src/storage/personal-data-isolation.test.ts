import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "./database.js";
import { withPersonalOwner } from "./personal-scope.js";
import { savePersonalWeather, personalWeatherDay } from "../personal-weather/log.js";
import { listWardrobe, removeWardrobeItem, saveWardrobeItem } from "../personal-weather/wardrobe.js";
import { readWardrobePhoto, removeWardrobePhoto, saveWardrobePhoto } from "../personal-weather/wardrobe-photo.js";
import { listCustomMetrics, saveCustomMetric } from "../personal-weather/custom-metrics.js";
import { listCustomReports, saveCustomReport } from "../answer-tools/custom-reports.js";
import { getSportsReport, saveSportsReport } from "../sports/store.js";
import { readSportsPhoto, saveSportsPhoto } from "../sports/photos.js";
import { listAuroraObservations, saveAuroraObservation } from "../aurora/observations.js";
import { suggestOutfit } from "../answer-tools/outfit.js";
import { wakeDueCheckins } from "../answer-tools/checkin-wake.js";
import { listCheckins, saveCheckin } from "../answer-tools/checkins.js";

const url = process.env.RASTER_TEST_DATABASE_URL;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII=", "base64");
const place = { latitude: 43.2179, longitude: -121.4251, timezone: "UTC" };
const day = { ...place, date: "2025-08-12" };
const entry = (notes: string) => ({
  id: randomUUID(),
  ...place,
  kind: "observation",
  localTime: day.date + "T10:00",
  notes,
  measurements: {},
});
const run =
  (id: string) =>
  <T>(fn: () => T) =>
    withPersonalOwner(id, fn);

describe.skipIf(!url)("household personal archives in PostgreSQL", () => {
  it("separates wardrobes, photo bytes, metrics, observations and reports across simultaneous profiles", async () => {
    const db = new Database(url ?? "");
    const firstId = randomUUID(),
      secondId = randomUUID(),
      first = run(firstId),
      second = run(secondId);
    const shirt = { id: randomUUID(), label: "Base layer", garment: "fleece" };
    const metric = { id: randomUUID(), label: "Wind chill perception", unit: "index" };
    const report = {
      id: randomUUID(),
      spec: { title: "On the trail", fields: [{ id: "note", label: "Note", kind: "text" }] },
      values: { note: "First person's private answer" },
    };
    const sports = {
      id: randomUUID(),
      kind: "condition",
      sport: "bike",
      name: "Ridge",
      occurredAt: "2025-08-12T15:00Z",
      surface: "dirt",
      status: "muddy",
    };
    const aurora = { id: randomUUID(), ...place, observedAt: "2025-08-12T22:00Z", sighting: "seen" };
    try {
      await Promise.all([first(() => saveWardrobeItem(db, shirt)), second(() => saveWardrobeItem(db, { ...shirt, id: randomUUID() }))]);
      await first(() => saveWardrobePhoto(db, shirt.id, png, "image/png"));
      expect((await first(() => readWardrobePhoto(db, shirt.id)))?.bytes).toEqual(png);
      expect(await second(() => readWardrobePhoto(db, shirt.id))).toBeNull();
      await expect(second(() => saveWardrobePhoto(db, shirt.id, png, "image/png"))).rejects.toMatchObject({ status: 404 });
      await expect(second(() => saveWardrobeItem(db, shirt))).rejects.toMatchObject({ status: 409 });
      await second(() => removeWardrobePhoto(db, shirt.id));
      expect(await second(() => removeWardrobeItem(db, { id: shirt.id }))).toEqual({ removed: false });
      expect((await first(() => readWardrobePhoto(db, shirt.id)))?.bytes).toEqual(png);
      expect((await second(() => listWardrobe(db))).map((item) => item.id)).not.toContain(shirt.id);
      await first(() => saveCustomMetric(db, metric));
      expect(await second(() => listCustomMetrics(db))).toHaveLength(0);
      await expect(
        second(() => savePersonalWeather(db, { ...entry("Unknown"), customMetrics: [{ id: metric.id, value: 0 }] })),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        second(() => savePersonalWeather(db, { ...entry("Unknown"), wardrobe: [{ id: shirt.id, state: "wear" }] })),
      ).rejects.toMatchObject({ status: 409 });
      await Promise.all([
        first(() =>
          savePersonalWeather(db, { ...entry("Warm"), measurements: { temperatureC: 4 }, clothing: "Fleece", comfort: "just-right" }),
        ),
        second(() =>
          savePersonalWeather(db, { ...entry("Cold"), measurements: { temperatureC: 4 }, clothing: "Jacket", comfort: "just-right" }),
        ),
        first(() => saveCustomReport(db, report)),
        first(() => saveSportsReport(db, sports)),
        first(() => saveAuroraObservation(db, aurora)),
      ]);
      await first(() => saveSportsPhoto(db, sports.id, png, "image/png"));
      expect((await first(() => readSportsPhoto(db, sports.id)))?.bytes).toEqual(png);
      expect(await second(() => getSportsReport(db, sports.id))).toBeNull();
      expect(await second(() => readSportsPhoto(db, sports.id))).toBeNull();
      await expect(second(() => saveSportsPhoto(db, sports.id, png, "image/png"))).rejects.toMatchObject({ status: 404 });
      expect(await second(() => listCustomReports(db))).toHaveLength(0);
      expect(await first(() => listCustomReports(db))).toHaveLength(1);
      expect((await second(() => listAuroraObservations(db, day))).observations).toHaveLength(0);
      expect((await first(() => listAuroraObservations(db, day))).observations).toHaveLength(1);
      expect((await first(() => personalWeatherDay(db, day))).entries.map((item) => item.notes)).toEqual(["Warm"]);
      expect((await second(() => personalWeatherDay(db, day))).entries.map((item) => item.notes)).toEqual(["Cold"]);
      expect((await first(() => suggestOutfit(db, { ...place, temperatureC: 4 }))).outfit?.items).toEqual(["Fleece"]);
      expect((await second(() => suggestOutfit(db, { ...place, temperatureC: 4 }))).outfit?.items).toEqual(["Jacket"]);
      expect((await db.pool.query("SELECT owner_id FROM domain_events WHERE correlation_id=$1", [report.id])).rows).toEqual([
        { owner_id: firstId },
      ]);
    } finally {
      await db.close();
    }
  });
  it("rolls back a multi-person write if either profile's entry fails", async () => {
    const db = new Database(url ?? "");
    const first = run(randomUUID()),
      second = run(randomUUID());
    const own = entry("Only if both save"),
      other = { ...entry("Somebody else"), wardrobe: [{ id: randomUUID(), state: "wear" }] };
    try {
      await expect(
        db.transaction(async (client) => {
          await first(() => savePersonalWeather(db, own, client));
          await second(() => savePersonalWeather(db, other, client));
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await first(() => personalWeatherDay(db, day))).entries).toEqual([]);
      expect((await db.pool.query("SELECT 1 FROM domain_events WHERE correlation_id=$1", [own.id])).rowCount).toBe(0);
    } finally {
      await db.close();
    }
  });
  it("wakes each registered person's check-in without moving or exposing records between profiles", async () => {
    const db = new Database(url ?? "");
    const firstId = randomUUID(),
      secondId = randomUUID(),
      unknownId = randomUUID();
    const scopes = [firstId, secondId, unknownId];
    const ids = scopes.map(() => randomUUID());
    const now = new Date("1901-01-01T00:00:00Z"),
      dueAt = "1901-01-02T00:00:00Z";
    try {
      await db.pool.query("INSERT INTO household_profiles(id,name,relationship) VALUES($1,'Runner','other'),($2,'Skier','other')", [
        firstId,
        secondId,
      ]);
      await Promise.all(
        scopes.map((id, index) => run(id)(() => saveCheckin(db, { id: ids[index], label: "Check the weather", dueAt }, now))),
      );
      expect((await run(secondId)(() => listCheckins(db, now))).map((item) => item.id)).toEqual([ids[1]]);
      const wake = await wakeDueCheckins(db, new Date("1901-01-03T00:00:00Z"), { household: true });
      expect(wake.woke).toBe(2);
      const result = await db.pool.query(
        "SELECT w.owner_id,e.owner_id AS event_owner FROM personal_checkin_wakes w JOIN domain_events e USING(event_id) WHERE checkin_id=ANY($1::uuid[]) ORDER BY w.owner_id",
        [ids],
      );
      expect(result.rows).toEqual([firstId, secondId].sort().map((id) => ({ owner_id: id, event_owner: id })));
    } finally {
      await db.pool.query("DELETE FROM personal_checkins WHERE id=ANY($1::uuid[])", [ids]);
      await db.pool.query("DELETE FROM household_profiles WHERE id=ANY($1::text[])", [scopes]);
      await db.close();
    }
  });
});
