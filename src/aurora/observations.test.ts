import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { listAuroraObservations, parseAuroraObservation, saveAuroraObservation } from "./observations.js";

const where = { latitude: 48.8797, longitude: -120.4158, timezone: "America/Los_Angeles" };
const firstTime = "2025-11-02T01:14:00-07:00";
const secondTime = "2025-11-02T01:14:00-08:00";
const report = () => ({
  id: randomUUID(),
  ...where,
  observedAt: firstTime,
  sighting: "seen",
  notes: "  Green band.  ",
  direction: "N",
  brightness: "faint",
});

describe("owner-reported aurora observations", () => {
  it("normalizes the exact instant across the repeated DST hour, without inferring a sighting", () => {
    expect(parseAuroraObservation(report())).toMatchObject({
      observedAt: "2025-11-02T08:14:00.000Z",
      notes: "Green band.",
      sighting: "seen",
    });
    expect(parseAuroraObservation({ ...report(), observedAt: secondTime, sighting: "not-seen" })).toMatchObject({
      observedAt: "2025-11-02T09:14:00.000Z",
      sighting: "not-seen",
    });
    expect(parseAuroraObservation({ ...report(), sighting: "uncertain", direction: undefined, brightness: undefined })).toMatchObject({
      sighting: "uncertain",
      direction: null,
      brightness: null,
    });
  });
  it("rejects normalization of impossible local dates or clock readings, missing or invalid offsets", () => {
    for (const observedAt of [
      "2025-11-02T01:14",
      "2025-02-29T01:14Z",
      "2025-11-02T24:00Z",
      "2025-11-02T01:14:60Z",
      "2025-11-02T01:14+14:15",
      "2025-11-02T01:14+15:00",
    ]) {
      expect(() => parseAuroraObservation({ ...report(), observedAt })).toThrow("UTC offset");
    }
  });
  it("bounds coordinates, notes and categorical details and rejects extraneous payloads", () => {
    expect(() => parseAuroraObservation({ ...report(), latitude: 91 })).toThrow("location");
    expect(() => parseAuroraObservation({ ...report(), longitude: "-120.4158" })).toThrow("location");
    expect(() => parseAuroraObservation({ ...report(), timezone: "Invented/Zone" })).toThrow("time zone");
    expect(() => parseAuroraObservation({ ...report(), brightness: "yes" })).toThrow("faint");
    expect(() => parseAuroraObservation({ ...report(), notes: "x".repeat(2001) })).toThrow("2,000");
    expect(() => parseAuroraObservation({ ...report(), forecastKp: 9 })).toThrow("Unknown");
  });
});

const url = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!url)("aurora sightings in real PostgreSQL", () => {
  it("persists explicit reports, scopes them to owner and civil day, and emits just one private event per report", async () => {
    const db = new Database(url ?? "");
    const first = report();
    const second = {
      ...report(),
      sighting: "not-seen",
      observedAt: secondTime,
      notes: undefined,
      direction: undefined,
      brightness: undefined,
    };
    try {
      const [one, retry] = await Promise.all([saveAuroraObservation(db, first), saveAuroraObservation(db, first)]);
      const two = await saveAuroraObservation(db, second);
      expect(retry).toEqual(one);
      expect(one.recordedAt > one.observedAt).toBe(true);
      expect(two).toMatchObject({ id: second.id, observedAt: "2025-11-02T09:14:00.000Z", sighting: "not-seen" });
      expect(two).not.toHaveProperty("notes");
      expect(two).not.toHaveProperty("latitude");
      await expect(saveAuroraObservation(db, { ...first, sighting: "uncertain" })).rejects.toMatchObject({ status: 409 });
      await expect(saveAuroraObservation(db, { ...report(), observedAt: new Date(Date.now() + 65_000).toISOString() })).rejects.toThrow(
        "future",
      );
      await db.pool.query(
        `INSERT INTO personal_aurora_observations
        (owner_id,id,location_key,latitude,longitude,timezone,observed_at,sighting)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        ["another-owner", randomUUID(), "48.8797,-120.4158", where.latitude, where.longitude, where.timezone, secondTime, "uncertain"],
      );
      expect(await listAuroraObservations(db, { ...where, date: "2025-11-02" })).toEqual({ observations: [two, one], truncated: false });
      expect(
        await listAuroraObservations(db, {
          ...where,
          latitude: String(where.latitude),
          longitude: String(where.longitude),
          date: "2025-11-02",
        }),
      ).toEqual({ observations: [two, one], truncated: false });
      expect((await listAuroraObservations(db, { ...where, date: "2025-11-01" })).observations).toEqual([]);
      expect((await listAuroraObservations(db, { ...where, latitude: 49, date: "2025-11-02" })).observations).toEqual([]);
      const events = await db.pool.query("SELECT payload FROM domain_events WHERE aggregate_id=$1", [first.id]);
      expect(events.rows).toEqual([{ payload: { observationId: first.id } }]);
    } finally {
      await db.close();
    }
  });
});
