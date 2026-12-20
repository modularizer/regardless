import { describe, expect, it } from "vitest";
import { appendCapture, locationKey } from "../archive/snapshots.js";
import { createHash } from "node:crypto";
import { Database } from "../storage/database.js";
import {
  importSnowOutcomes,
  observedSnowForecast,
  parseSnowOutcomes,
  parseSnowVerification,
  snowReliability,
  summarizeSnow,
} from "./snow.js";
const place = { latitude: 39.9144, longitude: -105.2145, timezone: "America/Denver" };
const row = (snowed: boolean | null) => ({
  date: "2024-01-15",
  captureId: "fixture",
  forecastCheckedAt: "2024-01-10T06:00:00Z",
  forecastIssuedAt: "2024-01-10T04:00:00Z",
  forecast: "Chance Snow",
  outcome: snowed === null ? null : { snowed, kind: "measured", source: "Fixture" },
});
describe("snow forecast verification", () => {
  it("reports sample totals and uncertainty without calling unknown outcomes false", () => {
    const summary = summarizeSnow(
      [...Array.from({ length: 6 }, () => row(true)), ...Array.from({ length: 4 }, () => row(false)), row(null)],
      12,
    );
    expect(summary).toMatchObject({ rate: 0.6, forecastSnowDays: 11, matchedDays: 10, snowDays: 6, missingOutcomes: 1, coverageDays: 12 });
    expect(summary.interval?.low).toBeLessThan(0.6);
    expect(summary.interval?.high).toBeGreaterThan(0.6);
    expect(summarizeSnow([row(true)], 1).rate).toBeNull();
  });
  it("counts named snowfall but not snow cover, blowing snow, or post-cutoff issuance", () => {
    const start = new Date("2024-01-15T07:00:00Z"),
      end = new Date(+start + 86_400_000),
      cutoff = new Date("2024-01-10T07:00:00Z");
    const fixture = (shortForecast: string, updateTime = "2024-01-10T06:00:00Z") =>
      JSON.stringify({
        properties: {
          updateTime,
          periods: [{ startTime: start.toISOString(), endTime: new Date(+start + 3_600_000).toISOString(), shortForecast }],
        },
      });
    expect(observedSnowForecast(fixture("Chance Light Snow"), start, end, cutoff, cutoff)?.snowPredicted).toBe(true);
    expect(observedSnowForecast(fixture("Blowing Snow"), start, end, cutoff, cutoff)?.snowPredicted).toBe(false);
    expect(observedSnowForecast(fixture("Snow Level 1000 feet"), start, end, cutoff, cutoff)?.snowPredicted).toBe(false);
    expect(observedSnowForecast(fixture("Snow", "2024-01-10T08:00:00Z"), start, end, cutoff, cutoff)).toBeNull();
  });
  it("rejects temperatures/snow-depth proxies and source/lead/time mismatches", () => {
    expect(() => parseSnowOutcomes({ ...place, outcomes: [{ date: "2024-01-09", snowDepthCm: 3 }] })).toThrow("Unexpected");
    expect(() =>
      parseSnowOutcomes({
        ...place,
        outcomes: [{ date: "2024-01-09", snowed: false, observationKind: "modeled", observationSource: "Example" }],
      }),
    ).toThrow("observed or measured");
    expect(() => parseSnowVerification({ ...place, leadDays: 0 })).toThrow("one and seven");
    expect(() => parseSnowVerification({ ...place, leadDays: 5, source: "nws-guess" })).toThrow("Weather.gov");
    expect(() => parseSnowVerification({ ...place, leadDays: 5, toDate: "2099-01-01" })).toThrow("completed");
  });
});
const connection = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!connection)("archived snow matches in PostgreSQL", () => {
  it("joins verified dates to a timely capture, excludes late revisions and dedupes outcomes", async () => {
    const db = new Database(connection ?? "");
    const key = locationKey(place);
    const date = "2024-01-15",
      early = "2024-01-10T06:00:00.000Z",
      late = "2024-01-10T08:00:00.000Z";
    const first = "2024-01-15T07:00:00.000Z",
      last = "2024-01-16T06:00:00.000Z";
    const outcome = {
      ...place,
      outcomes: [{ date, snowed: false, observationKind: "measured", observationSource: "Controlled local fixture" }],
    };
    try {
      for (const [captureAt, title] of [
        [early, "Chance Snow Showers"],
        [late, "Mostly Sunny"],
      ]) {
        const retrievedAt = captureAt!,
          body = JSON.stringify({
            properties: {
              updateTime: retrievedAt,
              periods: [{ startTime: first, endTime: "2024-01-15T08:00:00.000Z", shortForecast: title }],
            },
          });
        const hash = createHash("sha256").update(body).digest("hex");
        await appendCapture(db, place, { body, retrievedAt, sourceSha: hash, forecastSha: hash, first, last }, "weather-gov");
        await db.pool.query(
          `UPDATE archive_checks a SET checked_at=$1 FROM forecast_captures c
          WHERE c.id=a.forecast_capture_id AND c.location_key=$2 AND c.retrieved_at=$1 AND c.source_id='weather-gov'`,
          [retrievedAt, key],
        );
      }
      expect(await importSnowOutcomes(db, outcome)).toMatchObject({ inserted: 1, duplicates: 0 });
      expect(await importSnowOutcomes(db, outcome)).toMatchObject({ inserted: 0, duplicates: 1 });
      await expect(importSnowOutcomes(db, { ...outcome, outcomes: [{ ...outcome.outcomes[0], snowed: true }] })).rejects.toThrow(
        "different outcome",
      );
      const exact = await snowReliability(db, { ...place, leadDays: 5, fromDate: date, toDate: date });
      expect(exact).toMatchObject({
        coverageDays: 1,
        forecastSnowDays: 1,
        matchedDays: 1,
        snowDays: 0,
        rate: null,
        evidence: [{ forecast: "Chance Snow Showers", outcome: { snowed: false } }],
      });
      const after = await snowReliability(db, { ...place, leadDays: 4, fromDate: date, toDate: date });
      expect(after.forecastSnowDays).toBe(0);
    } finally {
      await db.close();
    }
  });
});
