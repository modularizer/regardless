import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { saveHouseholdProfile } from "../storage/household.js";
import { withPersonalOwner } from "../storage/personal-scope.js";
import { listSavedPublicReports } from "./references.js";

const url = process.env.RASTER_TEST_DATABASE_URL;
it.skipIf(!url)(
  "projects at most 40 stable recent unverified references per owner without exposing source URLs or titles in the view",
  async () => {
    const db = new Database(url!);
    try {
      const [first, second] = await Promise.all(
        ["First", "Second"].map((name) => saveHouseholdProfile(db, { name: name + "-" + randomUUID(), relationship: "other" })),
      );
      const sql = `INSERT INTO weather_report_references
      (owner_id,id,source_id,source_label,kind,title,source_url,photo_count,saved_at)
      SELECT $1,LPAD(to_hex(n),64,'0'),'fixture','Fixture','site',$2,'https://example.test/private-test-marker',1,$4::timestamptz
      FROM generate_series(1,$3::int) AS n`;
      const time = "2026-12-16T18:00:00.000Z";
      await db.pool.query(sql, [first!.id, "Owner A reference", 43, time]);
      await db.pool.query(sql, [second!.id, "Owner B reference", 1, time]);
      const reports = await withPersonalOwner(first!.id, () => listSavedPublicReports(db));
      expect(reports.reports).toHaveLength(40);
      expect(reports.reports.every((row) => row.title === "Owner A reference" && row.trust === "unverified")).toBe(true);
      expect(reports.reports.map((row) => row.id)).toEqual(Array.from({ length: 40 }, (_, i) => (i + 1).toString(16).padStart(64, "0")));
      const alternate = await withPersonalOwner(second!.id, () => listSavedPublicReports(db));
      expect(alternate.reports).toHaveLength(1);
      expect(alternate.reports[0]).toMatchObject({ title: "Owner B reference", photoCount: 1, trust: "unverified" });
      const {
        rows: [shape],
      } = await db.pool.query("SELECT * FROM saved_public_weather_report_evidence WHERE owner_id=$1 LIMIT 1", [first!.id]);
      expect(Object.keys(shape).sort()).toEqual(["id", "kind", "owner_id", "photo_count", "published_at", "saved_at", "trust"]);
    } finally {
      await db.close();
    }
  },
);
