import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { saveImage, type Camera } from "../webcams/archive.js";
import { inspectImage } from "../webcams/images.js";
import { classificationTasks, createClassification, decideClassification, submitClassification, webcamClassifications } from "./store.js";
const url = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!url)("webcam classification persistence", () => {
  it("retains image provenance and hides all candidates until approval", async () => {
    const db = new Database(url ?? "");
    const camera: Camera = {
      id: "class-" + randomUUID(),
      label: "Test camera",
      credit: "Synthetic image",
      latitude: 44,
      longitude: -121,
      source: { kind: "file", path: "unused" },
    };
    const img = inspectImage(
      Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII=", "base64"),
    );
    const observed = new Date("2026-01-02T01:00:00Z");
    try {
      expect(await saveImage(db, camera, img, observed)).toBe(true);
      const capture = (await db.pool.query<{ id: string }>("SELECT id FROM webcam_captures WHERE camera_id=$1", [camera.id])).rows[0]?.id;
      const packet = await createClassification(db, capture, "agent", "tester", "one");
      expect(packet.bytes).toEqual(img.bytes);
      expect(packet.task).toMatchObject({ sha256: img.sha256, observedAt: observed.toISOString() });
      const { taskId, captureId, sha256 } = packet.task;
      const input = {
        schema: 1,
        taskId,
        captureId,
        sha256,
        result: { visibility: "uncertain" },
        measurements: [{ rawText: "Temperature 32 °F" }],
      };
      await expect(submitClassification(db, taskId, input, true)).rejects.toThrow("review");
      expect(await submitClassification(db, taskId, input)).toMatchObject({ state: "review" });
      expect(await webcamClassifications(db, captureId)).toEqual([]);
      expect(await classificationTasks(db, captureId)).toMatchObject([{ state: "review" }]);
      expect(await decideClassification(db, taskId, "approve")).toMatchObject({ state: "recorded" });
      expect(await webcamClassifications(db, captureId)).toMatchObject([
        {
          captureId,
          sha256,
          observedAt: observed.toISOString(),
          result: { visibility: "uncertain" },
          measurements: [{ value: 0, unit: "°C" }],
        },
      ]);
      await expect(createClassification(db, capture, "agent", "tester", "one")).rejects.toThrow("already");
      const events = await db.pool.query("SELECT event_type FROM domain_events WHERE aggregate_id=$1 ORDER BY aggregate_sequence", [
        taskId,
      ]);
      expect(events.rows.map((row) => row.event_type)).toEqual([
        "webcamClassification.pending",
        "webcamClassification.review",
        "webcamClassification.recorded",
      ]);
    } finally {
      await db.close();
    }
  });
});
