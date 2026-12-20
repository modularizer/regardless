import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { getGroomingFeedReport, listGroomingFeedReports, saveGroomingFeed } from "./grooming-feed.js";
const source = () => ({
  id: "source-" + randomUUID(),
  label: "Local club",
  area: "Mountain district",
  publicUrl: "https://example.com/trails",
});
const event = {
  id: "1",
  name: "Loop",
  groomedAt: "2026-03-01T12:00:00Z",
  segments: [
    [
      { latitude: 44, longitude: -121 },
      { latitude: 44.1, longitude: -121 },
    ],
  ],
};
const body = (events: unknown[]) => JSON.stringify({ version: 1, events });
const connection = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!connection)("authorized grooming archive", () => {
  it("preserves provenance, replay, late imports, immutable revisions and separate receipts", async () => {
    const db = new Database(connection ?? ""),
      site = source();
    const firstAt = "2026-03-01T13:00:00Z",
      later = "2026-03-01T15:00:00Z",
      mid = "2026-03-01T14:00:00Z",
      last = "2026-03-01T16:00:00Z";
    try {
      const first = await saveGroomingFeed(db, site, body([event]), firstAt);
      expect(first.changed).toBe(1);
      expect(await saveGroomingFeed(db, site, body([event]), firstAt)).toMatchObject({ receiptId: first.receiptId, changed: 0 });
      const redundant = await saveGroomingFeed(db, site, body([event]), later);
      expect(redundant).toMatchObject({ events: 1, changed: 0 });
      expect(redundant.receiptId).not.toBe(first.receiptId);
      const result = () => listGroomingFeedReports(db, { sourceId: site.id });
      const initial = (await result()).reports[0];
      expect(initial).toMatchObject({
        sourceLabel: site.label,
        sourceArea: site.area,
        retrievedAt: "2026-03-01T15:00:00.000Z",
        occurredAt: "2026-03-01T12:00:00.000Z",
        mapSegments: event.segments,
        routePointCount: 2,
      });
      await saveGroomingFeed(db, site, body([{ ...event, status: "Classic tracks" }]), mid);
      expect((await result()).reports[0]?.id).toBe(initial?.id);
      await saveGroomingFeed(db, site, body([{ ...event, status: "Classic tracks" }]), last);
      expect((await result()).reports[0]).toMatchObject({ status: "Classic tracks" });
      expect(await getGroomingFeedReport(db, initial?.id ?? "")).toMatchObject({ segments: event.segments });
      expect(await listGroomingFeedReports(db, { sourceId: site.id, from: "2026-03-01T12:10:00Z" })).toEqual({
        reports: [],
        truncated: false,
      });
      const archived = await db.pool.query(
        "SELECT count(*)::integer AS count,count(DISTINCT sha256)::integer AS bodies FROM grooming_feed_receipts WHERE source_id=$1",
        [site.id],
      );
      expect(archived.rows).toEqual([{ count: 4, bodies: 2 }]);
    } finally {
      await db.close();
    }
  });
  it("rejects invalid coordinates, repeated IDs and future grooming", async () => {
    const db = new Database(connection ?? ""),
      site = source();
    try {
      const at = "2026-03-01T13:00:00Z";
      await expect(saveGroomingFeed(db, site, body([event, event]), at)).rejects.toThrow("appear once");
      await expect(saveGroomingFeed(db, site, body([{ ...event, point: { latitude: 444, longitude: 0 } }]), at)).rejects.toThrow(
        "latitude",
      );
      await expect(saveGroomingFeed(db, site, body([{ ...event, groomedAt: "2026-03-02T00:00Z" }]), at)).rejects.toThrow("past");
    } finally {
      await db.close();
    }
  });
});
