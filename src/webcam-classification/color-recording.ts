/** Link color evidence to the exact archived bytes; report estimates, not measurements. */
import type { Database } from "../storage/database.js";
import { classifyColors, decodeColorImage } from "./color.js";
import { ClassificationError } from "./contract.js";
import { createClassification, decideClassification, submitClassification, webcamClassifications } from "./store.js";

import { parseColorRegions } from "./color-regions.js";
export { parseColorRegions } from "./color-regions.js";

export async function recordWebcamColors(db: Database, captureId: unknown, input: unknown, decode = decodeColorImage) {
  const regions = parseColorRegions(input);
  // Region geometry is part of classifier identity; rerunning the same region is a read, not another result.
  const quantized = [regions.sky, regions.ground].flatMap((r) => [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10000)));
  const version = "rgb-v1-" + quantized.join("-");
  let packet: Awaited<ReturnType<typeof createClassification>>;
  try {
    packet = await createClassification(db, captureId, "deterministic", "local-colors", version);
  } catch (error) {
    if (error instanceof ClassificationError && error.status === 409 && error.message.includes("already has")) {
      const existing = (await webcamClassifications(db, captureId)).find((r) => r.classifier === "local-colors" && r.version === version);
      if (existing) return { recording: existing, reused: true };
    }
    throw error;
  }
  const { task, bytes } = packet;
  try {
    const classification = classifyColors(await decode(bytes), regions);
    const { sky, snowCover, evidence } = classification;
    const { sky: skyStats, ground: groundStats } = evidence;
    const percent = (n: number) => Math.round(n * 100);
    const notes = `Color estimate from selected regions (not a weather measurement). Sky: ${percent(skyStats.blueFraction)}% blue-like pixels; ground: ${percent(groundStats.snowLikeFraction)}% snow-like pixels. ${evidence.scope}`;
    const recording = await submitClassification(
      db,
      task.taskId,
      { schema: 1, taskId: task.taskId, captureId: task.captureId, sha256: task.sha256, result: { sky, snowCover }, notes },
      true,
    );
    return { recording, evidence, reused: false };
  } catch (error) {
    await decideClassification(db, task.taskId, "fail").catch(() => console.error("Could not close the pending webcam color task."));
    const detail = error instanceof Error ? error.message : "";
    throw new ClassificationError("Frame is saved, but color analysis could not finish. " + detail, detail.includes("ffmpeg") ? 503 : 422);
  }
}
