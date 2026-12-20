/** One permission-confirmed, private snapshot and optional offline analysis. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "../storage/database.js";
import { captureDue, saveImage } from "../webcams/archive.js";
import { remoteSnapshot } from "../webcams/source.js";
import { ClassificationError } from "./contract.js";
import { measurementsFromTranscript, tesseractTranscript } from "./ocr.js";
import { createClassification, decideClassification, submitClassification } from "./store.js";

import { parseWebcamLink } from "../webcams/capture-domain.js";
export { parseWebcamLink } from "../webcams/capture-domain.js";

type Ocr = {
  status: "not-requested" | "unavailable" | "failed" | "no-readings" | "recorded";
  taskId?: string;
  recording?: Awaited<ReturnType<typeof submitClassification>>;
};
type Agent = { status: "not-requested" | "failed" | "pending"; taskId?: string };
async function scan(db: Database, captureId: string, ocr: typeof tesseractTranscript): Promise<Ocr> {
  let taskId: string | undefined, dir: string | undefined;
  try {
    const packet = await createClassification(db, captureId, "deterministic", "local-tesseract", "visible-measurements-v1");
    taskId = packet.task.taskId;
    dir = await mkdtemp(join(tmpdir(), "regardless-webcam-link-"));
    const imagePath = join(dir, packet.task.imageFile);
    await writeFile(imagePath, packet.bytes, { mode: 0o600, flag: "wx" });
    const measurements = measurementsFromTranscript(await ocr(imagePath));
    if (!measurements.length) {
      await decideClassification(db, taskId, "fail");
      return { status: "no-readings", taskId };
    }
    const recording = await submitClassification(
      db,
      taskId,
      { schema: 1, taskId, captureId, sha256: packet.task.sha256, measurements },
      true,
    );
    return { status: "recorded", taskId, recording };
  } catch (error) {
    if (taskId) {
      try {
        await decideClassification(db, taskId, "fail");
      } catch {
        console.error("Could not close the pending webcam OCR task.");
      }
    }
    return {
      status: error instanceof Error && error.message.startsWith("Tesseract is not installed") ? "unavailable" : "failed",
      ...(taskId ? { taskId } : {}),
    };
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => console.error("Could not remove local webcam OCR working files."));
  }
}
export async function analyzeWebcamLink(
  db: Database,
  input: unknown,
  deps: { read?: typeof remoteSnapshot; ocr?: typeof tesseractTranscript } = {},
) {
  const { camera, source, mode } = parseWebcamLink(input);
  const cooldown = () =>
    new ClassificationError("This camera already has a capture in the current 10-minute slot. No new frame was analyzed.", 409);
  if (!(await captureDue(db, camera))) throw cooldown();
  const image = await (deps.read ?? remoteSnapshot)(source).catch(() => {
    throw new ClassificationError("Could not retrieve a public JPEG or PNG snapshot from that link.", 502);
  });
  const acquired = new Date();
  if (!(await saveImage(db, camera, image, acquired))) throw cooldown();
  const captureId = (
    await db.pool.query<{ id: string }>(
      `SELECT id FROM webcam_captures
    WHERE owner_id='self-hosted' AND camera_id=$1 AND acquired_at=$2 AND sha256=$3`,
      [camera.id, acquired, image.sha256],
    )
  ).rows[0]?.id;
  if (!captureId) throw new Error("New capture could not be read from the archive.");
  let agent: Agent = { status: "not-requested" };
  if (mode === "agent" || mode === "both") {
    try {
      const packet = await createClassification(db, captureId, "agent", "webcam-review", "review-v1");
      agent = { status: "pending", taskId: packet.task.taskId };
    } catch {
      agent = { status: "failed" };
    }
  }
  const ocr: Ocr =
    mode === "agent" || mode === "capture" ? { status: "not-requested" } : await scan(db, captureId, deps.ocr ?? tesseractTranscript);
  return { captureId, acquiredAt: acquired.toISOString(), sha256: image.sha256, ocr, agent };
}
