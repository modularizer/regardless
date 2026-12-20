import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { recordVerifiedDailyHighs } from "./forecast-calibration-archive.js";
import { validateVerifiedDailyHighs } from "./verified-daily-high.js";

const now = new Date("2025-11-04T12:00:00Z");
const place = { latitude: 40, longitude: -120, timezone: "America/Los_Angeles" };
const verified = { date: "2025-11-02", measuredHighC: 0, observationSource: "Station", evidenceRef: "evidence", verifiedAt: "2025-11-03T08:15:00Z" };
it("preserves a 25-hour fall-back day and an actual zero", () => {
  const result = validateVerifiedDailyHighs([verified], place, now)[0];
  expect(result?.measuredHighC).toBe(0);
  expect((result!.windowEnd - result!.windowStart) / 3_600_000).toBe(25);
});
it("rejects unfinished days, duplicate dates and verification before the local day ended", () => {
  expect(() => validateVerifiedDailyHighs([{ ...verified, date: "2025-11-04" }], place, now)).toThrow();
  expect(() => validateVerifiedDailyHighs([verified, verified], place, now)).toThrow();
  expect(() => validateVerifiedDailyHighs([{ ...verified, verifiedAt: "2025-11-03T07:59:59Z" }], place, now)).toThrow();
  expect(() => validateVerifiedDailyHighs([{ ...verified, verifiedAt: "2025-11-05T00:00:00Z" }], place, now)).toThrow();
});
const dbUrl = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!dbUrl)("PostgreSQL verified-high intake", () => {
  it("commits evidence once and refuses a conflicting replacement", async () => {
    const db = new Database(dbUrl!);
    try {
      expect(await recordVerifiedDailyHighs(db, place, [verified])).toBe(1);
      expect(await recordVerifiedDailyHighs(db, place, [verified])).toBe(0);
      await expect(recordVerifiedDailyHighs(db, place, [{ ...verified, measuredHighC: 9 }])).rejects.toThrow(/different verified daily high/);
      const { rows } = await db.pool.query("SELECT measured_high_c FROM verified_daily_highs WHERE outcome_date=$1::date", [verified.date]);
      expect(rows).toEqual([{ measured_high_c: 0 }]);
    } finally { await db.close(); }
  });
});
