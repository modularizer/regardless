import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { createCaptureTask, type SourceDefinition } from "./contract.js";
import { claim, decide, getClaimedTask, queue, status, submit } from "./jobs.js";
import { inspectImage } from "../webcams/images.js";

const connection = process.env.RASTER_TEST_DATABASE_URL;
const source: SourceDefinition = {
  id: "fixture-source",
  label: "Fixture Forecast",
  kind: "published-forecast",
  mode: "browser",
  policy: "review",
  origin: "https://weather.example.org",
  url: "https://weather.example.org/bend",
  cadenceMinutes: 15,
};
const location = { label: "Bend test", latitude: 44.0582, longitude: -121.3153 };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII=", "base64");
function task(s = source) {
  return createCaptureTask(s, { id: randomUUID(), location, requestedAt: new Date().toISOString() });
}

describe.skipIf(!connection)("source queue in PostgreSQL", () => {
  it("leases exclusively, rejects stale submissions and archives after approval only", async () => {
    const db = new Database(connection ?? "");
    const job = task({ ...source, id: "source-" + randomUUID() });
    try {
      expect(await queue(db, job, true)).toBe(true);
      expect(await queue(db, { ...job, id: randomUUID() }, true)).toBe(false);
      const claims = await Promise.all([claim(db, "browser", job.id), claim(db, "browser", job.id)]);
      expect(claims.filter(Boolean)).toHaveLength(1);
      const pick = claims.find((x) => x !== null);
      if (!pick) throw new Error("Missing claim");
      const result = {
        version: 1,
        taskId: job.id,
        sourceId: job.source.id,
        kind: source.kind,
        location,
        observedUrl: source.url,
        capturedAt: new Date().toISOString(),
        rows: [{ validAt: new Date().toISOString(), temperatureC: 0 }],
      };
      await expect(getClaimedTask(db, job.id, randomUUID())).rejects.toThrow("lease");
      await expect(submit(db, job.id, pick.leaseToken, { ...result, observedUrl: "https://unapproved.example.com" })).rejects.toThrow(
        "origin",
      );
      expect(await submit(db, job.id, pick.leaseToken, result)).toBe("review");
      expect((await status(db, job.id))[0]?.rows).toBeUndefined();
      expect((await status(db, job.id, true))[0]?.rows?.[0]?.temperatureC).toBe(0);
      await decide(db, job.id, true);
      await expect(decide(db, job.id, true)).rejects.toThrow("review");
      expect((await status(db, job.id))[0]).toMatchObject({ state: "archived", rows: [{ temperatureC: 0 }] });
      const events = await db.pool.query("SELECT event_type FROM domain_events WHERE aggregate_id=$1 ORDER BY aggregate_sequence", [
        job.id,
      ]);
      expect(events.rows.map((row) => row.event_type)).toEqual([
        "sourceCapture.queued",
        "sourceCapture.running",
        "sourceCapture.review",
        "sourceCapture.archived",
      ]);
    } finally {
      await db.close();
    }
  });
  it("archives a validated webcam image and links it to the existing webcam archive", async () => {
    const db = new Database(connection ?? "");
    const job = task({ ...source, id: "cam-" + randomUUID(), kind: "webcam", policy: "auto", mode: "automated" });
    try {
      await queue(db, job);
      const pick = await claim(db, "automated", job.id);
      if (!pick) throw new Error("Missing claim");
      expect(
        await submit(
          db,
          job.id,
          pick.leaseToken,
          {
            version: 1,
            taskId: job.id,
            sourceId: job.source.id,
            kind: "webcam",
            location,
            observedUrl: source.url,
            capturedAt: new Date().toISOString(),
            imageFile: "picture.png",
          },
          inspectImage(png),
        ),
      ).toBe("archived");
      const r = await db.pool.query("SELECT bytes FROM webcam_captures JOIN webcam_images USING(sha256) WHERE webcam_captures.id=$1", [
        job.id,
      ]);
      expect(r.rows[0]?.bytes).toEqual(png);
      expect((await status(db, job.id))[0]?.webcamImageId).toBe(job.id);
    } finally {
      await db.close();
    }
  });
});
