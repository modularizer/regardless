/** Owner-only import of explicitly dated georeferenced frames from HTTPS or files. */
import { open } from "node:fs/promises";
import { Database } from "../storage/database.js";
import { fileSnapshot, remoteSnapshot } from "../webcams/source.js";
import { rasterFrames, saveRaster } from "./imagery.js";

const path = process.argv[2];
if (!path) throw new Error("Usage: npm run imagery:collect -- /path/to/frames.json");
const handle = await open(path, "r");
let config: unknown;
try {
  const stat = await handle.stat();
  if (!stat.isFile() || stat.size > 64 * 1024) throw new Error("Frame list must be a file no larger than 64 KiB");
  const buffer = Buffer.alloc(64 * 1024 + 1);
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  if (offset === buffer.length) throw new Error("Frame list exceeds 64 KiB");
  config = JSON.parse(buffer.subarray(0, offset).toString("utf8"));
} finally {
  await handle.close();
}

const frames = rasterFrames(config, path);
const db = new Database(process.env.DATABASE_URL ?? "");
let captured = 0,
  skipped = 0,
  failed = 0;
try {
  for (const frame of frames) {
    try {
      const image = frame.source.kind === "https" ? await remoteSnapshot(frame.source.url) : await fileSnapshot(frame.source.path);
      if (await saveRaster(db, frame, image)) captured++;
      else skipped++;
    } catch (error) {
      failed++;
      console.error(frame.productId + ": " + (error instanceof Error ? error.message : "Capture failed"));
    }
  }
} finally {
  await db.close();
}
console.log(JSON.stringify({ captured, skipped, failed }));
if (failed) process.exitCode = 1;
