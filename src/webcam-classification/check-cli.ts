import { open } from "node:fs/promises";
import { Database } from "../storage/database.js";
import { analyzeWebcamLink } from "./analyze-link.js";
import { parseColorRegions, recordWebcamColors } from "./color-recording.js";
async function config(file: string): Promise<unknown> {
  const handle = await open(file, "r");
  try {
    const max = 16384,
      stat = await handle.stat();
    if (!stat.isFile() || stat.size > max) throw new Error("Use a regular JSON config of at most 16 KiB.");
    const buf = Buffer.alloc(max + 1);
    let total = 0;
    while (total < buf.length) {
      const { bytesRead } = await handle.read(buf, total, buf.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total > max) throw new Error("Camera config exceeds 16 KiB.");
    return JSON.parse(buf.toString("utf8", 0, total));
  } finally {
    await handle.close();
  }
}
async function main() {
  const [action, file, id, extra] = process.argv.slice(2);
  if (!file || extra !== undefined || !((action === "capture" && !id) || (action === "colors" && id)))
    throw new Error("Usage: npm run webcam:check -- capture CAMERA.json | colors REGIONS.json CAPTURE_ID");
  const raw = await config(file),
    db = new Database(process.env.DATABASE_URL ?? "");
  try {
    if (action === "colors") {
      if (!id) throw new Error("Choose a saved frame.");
      console.log(JSON.stringify(await recordWebcamColors(db, id, raw), null, 2));
      return;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Enter a camera JSON configuration.");
    const { colorRegions, ...camera } = Object.fromEntries(Object.entries(raw));
    const regions = colorRegions === undefined ? undefined : parseColorRegions(colorRegions);
    const frame = await analyzeWebcamLink(db, camera);
    let colors: unknown;
    if (regions) {
      try {
        colors = await recordWebcamColors(db, frame.captureId, regions);
      } catch (error) {
        colors = { status: "failed", message: error instanceof Error ? error.message : "Could not analyze colors." };
        process.exitCode = 1;
      }
    }
    console.log(JSON.stringify({ ...frame, ...(regions ? { colors } : {}) }, null, 2));
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Webcam check failed.");
  process.exitCode = 1;
});
