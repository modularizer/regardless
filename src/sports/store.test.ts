import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { getSportsReport, listSportsReports, parseSportsReport, saveSportsReport } from "./store.js";
const point = { latitude: 44.1, longitude: -121.2 };
const sample = () => ({
  id: randomUUID(),
  kind: "condition",
  sport: "Bike",
  name: "Ridge",
  occurredAt: "2026-07-02T08:00:00-07:00",
  segments: [[{ ...point, time: "2026-07-02T07:00:00-07:00", elevationM: 0 }], [point]],
  metrics: [{ name: "Puddles", unit: "count", value: 0 }],
  surface: "dirt",
  status: "muddy",
});
describe("sports reports", () => {
  it("normalizes times and keeps route divisions and zeros", () => {
    expect(parseSportsReport(sample())).toMatchObject({
      sport: "bike",
      occurredAt: "2026-07-02T15:00:00.000Z",
      segments: [[{ ...point, time: "2026-07-02T14:00:00.000Z", elevationM: 0 }], [point]],
      metrics: [{ value: 0 }],
    });
  });
  it("keeps trail crowds and parking distinct, and accepts either on its own", () => {
    const base = { ...sample(), segments: [], metrics: [], surface: "", status: "" };
    expect(parseSportsReport({ ...base, crowds: { parking: "full" } }).crowds).toEqual({ parking: "full" });
    expect(parseSportsReport({ ...base, crowds: { trail: "empty", parking: "full" } }).crowds).toEqual({ trail: "empty", parking: "full" });
    expect(() => parseSportsReport({ ...base, crowds: { trail: "full" } })).toThrow("trail crowd");
    expect(() => parseSportsReport({ ...sample(), kind: "grooming", crowds: { parking: "full" } })).toThrow("condition report");
  });
  it("requires grooming geometry and rejects oversized, invalid or empty input", () => {
    expect(() => parseSportsReport({ ...sample(), kind: "grooming", segments: [] })).toThrow("pin");
    expect(() => parseSportsReport({ ...sample(), segments: [Array(5001).fill(point)] })).toThrow("5,000");
    expect(() => parseSportsReport({ ...sample(), point: { latitude: 91, longitude: 0 } })).toThrow("latitude");
    expect(() => parseSportsReport({ ...sample(), occurredAt: "2026-02-30T08:00Z" })).toThrow("valid date");
    expect(() => parseSportsReport({ ...sample(), segments: [], metrics: [], surface: "", status: "", point })).toThrow("condition");
  });
});
const connection = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!connection)("sports PostgreSQL", () => {
  it("saves concurrent retries once and returns private summaries without route geometry", async () => {
    const db = new Database(connection ?? "");
    const report = { ...sample(), sport: "Bike " + randomUUID().slice(0, 8), crowds: { trail: "quiet", parking: "full" } };
    try {
      const [one, retry] = await Promise.all([saveSportsReport(db, report), saveSportsReport(db, report)]);
      expect(one).toEqual(retry);
      expect(await getSportsReport(db, report.id)).toEqual(one);
      await expect(saveSportsReport(db, { ...report, notes: "different" })).rejects.toMatchObject({ status: 409 });
      const list = await listSportsReports(db, {
        sport: report.sport,
        kind: "condition",
        from: "2026-07-02T00:00Z",
        to: "2026-07-03T00:00Z",
      });
      expect(list.reports).toHaveLength(1);
      expect(list.reports[0]).toMatchObject({ id: report.id, point, routePointCount: 2, crowds: report.crowds });
      expect(list.reports[0]).not.toHaveProperty("segments");
      const grooming = {
        ...report,
        id: randomUUID(),
        kind: "grooming",
        crowds: undefined,
        segments: [
          Array.from({ length: 300 }, (_, index) => ({ ...point, latitude: 44 + index / 1000, elevationM: 10 })),
          [
            { latitude: 45, longitude: -121 },
            { latitude: 46, longitude: -121 },
          ],
        ],
      };
      await saveSportsReport(db, grooming);
      const preview = (await listSportsReports(db, { sport: report.sport, kind: "grooming" })).reports[0]?.mapSegments;
      expect(preview?.map((s) => [s[0], s.at(-1)])).toEqual([
        [
          { latitude: 44, longitude: point.longitude },
          { latitude: 44.299, longitude: point.longitude },
        ],
        grooming.segments[1],
      ]);
      expect(preview?.flat().length).toBeLessThanOrEqual(120);
      const events = await db.pool.query("SELECT payload FROM domain_events WHERE aggregate_id=$1", [report.id]);
      expect(events.rows).toEqual([{ payload: { reportId: report.id, kind: "condition" } }]);
    } finally {
      await db.close();
    }
  });
});
