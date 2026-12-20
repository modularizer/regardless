/** Operator-only calibration. Archive photographs never leave the process automatically. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Database } from "../storage/database.js";
import { cameraIdPattern } from "../webcams/archive.js";
import { webcamMaxBytes } from "../webcams/images.js";
import { uuidPattern } from "./contract.js";
import { classifyColors, decodeColorImage } from "./color.js";
import { parseColorRegions } from "./color-recording.js";
import { backtestColors, type ColorFrame } from "./color-backtest.js";

const owner = "self-hosted";
const maxFrames = 80;
const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
function iso(value: unknown) {
  if (typeof value !== "string" || !isoPattern.test(value)) throw new Error("Enter an ISO timestamp in UTC (ending in Z).");
  const normalized = new Date(value).toISOString();
  if (normalized !== (value.length === 20 ? value.slice(0, -1) + ".000Z" : value)) throw new Error("Invalid UTC timestamp.");
  return normalized;
}
function camera(value: unknown) {
  if (typeof value !== "string" || !cameraIdPattern.test(value)) throw new Error("Use a valid camera ID.");
  return value;
}
type Capture = { capture_id: string; camera_id: string; acquired_at: Date; sha256: string };
type Image = { mime: string; bytes: Buffer };
async function image(db: Database, frame: Capture) {
  const result = (
    await db.pool.query<Image>(
      `SELECT i.mime,i.bytes FROM webcam_captures c JOIN webcam_images i USING(sha256)
    WHERE c.owner_id=$1 AND c.id=$2 AND c.sha256=$3 AND octet_length(i.bytes) BETWEEN 1 AND $4`,
      [owner, frame.capture_id, frame.sha256, webcamMaxBytes],
    )
  ).rows[0];
  if (
    !result ||
    !["image/jpeg", "image/png"].includes(result.mime) ||
    createHash("sha256").update(result.bytes).digest("hex") !== frame.sha256
  )
    throw new Error("Archived frame missing or invalid.");
  return result;
}
function metadata(frame: Capture) {
  return { captureId: frame.capture_id, cameraId: frame.camera_id, acquiredAt: frame.acquired_at.toISOString(), sha256: frame.sha256 };
}
async function prepare(db: Database, cameraId: string, cutoff: string, output: string) {
  const found = await db.pool.query<Capture>(
    `SELECT id AS capture_id,camera_id,acquired_at,sha256 FROM webcam_captures
    WHERE owner_id=$1 AND camera_id=$2 AND acquired_at<$3 ORDER BY acquired_at DESC,id LIMIT $4`,
    [owner, cameraId, cutoff, maxFrames + 1],
  );
  if (!found.rows.length) throw new Error("No training captures before that UTC cutoff.");
  const dir = resolve(output);
  await mkdir(dir, { mode: 0o700 });
  try {
    const frames = [];
    for (const frame of found.rows.slice(0, maxFrames).reverse()) {
      const data = await image(db, frame);
      const imageFile = frame.capture_id + (data.mime === "image/png" ? ".png" : ".jpg");
      await writeFile(join(dir, imageFile), data.bytes, { mode: 0o600, flag: "wx" });
      frames.push({ ...metadata(frame), imageFile });
    }
    const manifest = join(dir, "manifest.json");
    await writeFile(manifest, JSON.stringify({ schema: 1, cameraId, trainBefore: cutoff, frames }, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    return { manifest, frames: frames.length, truncated: found.rows.length > maxFrames };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
function fields(value: unknown, keys: string[], message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key)))
    throw new Error(message);
  return value as Record<string, unknown>;
}
async function readConfig(path: string): Promise<unknown> {
  const f = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    if (!(await f.stat()).isFile()) throw new Error("Use a regular JSON configuration file.");
    const b = Buffer.alloc(65537);
    let size = 0;
    while (size < b.length) {
      const { bytesRead } = await f.read(b, size, b.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size >= b.length) throw new Error("Configuration must be at most 64 KiB.");
    return JSON.parse(b.subarray(0, size).toString("utf8"));
  } finally {
    await f.close();
  }
}
async function run(db: Database, input: unknown) {
  const config = fields(input, ["cameraId", "target", "trainBefore", "regions", "frames", "candidate"], "Invalid backtest configuration.");
  const cameraId = camera(config.cameraId),
    trainBefore = iso(config.trainBefore),
    regions = parseColorRegions(config.regions);
  const target = config.target;
  if (target !== "sky" && target !== "snow") throw new Error("Choose sky or snow.");
  if (!Array.isArray(config.frames) || config.frames.length < 2 || config.frames.length > maxFrames)
    throw new Error("Review between 2 and 80 archived frames.");
  const reviewed = new Map<string, ColorFrame["label"]>();
  for (const entry of config.frames) {
    const { captureId, label } = fields(entry, ["captureId", "label"], "Each frame needs a capture ID and reviewed label.");
    if (typeof captureId !== "string" || !uuidPattern.test(captureId) || reviewed.has(captureId.toLowerCase()))
      throw new Error("Use distinct valid capture IDs.");
    if (
      label !== "uncertain" &&
      !(target === "sky" && (label === "clear" || label === "cloudy")) &&
      !(target === "snow" && (label === "snow-visible" || label === "none-visible"))
    )
      throw new Error("Choose labels appropriate for the selected target.");
    reviewed.set(captureId.toLowerCase(), label);
  }
  const nominated =
    config.candidate === undefined
      ? null
      : fields(config.candidate, ["threshold", "margin"], "Candidate needs numeric threshold and margin.");
  let candidate;
  if (nominated) {
    const { threshold, margin } = nominated;
    if (typeof threshold !== "number" || typeof margin !== "number") throw new Error("Candidate needs numeric threshold and margin.");
    candidate = { threshold, margin };
  }
  const { rows } = await db.pool.query<Capture>(
    `SELECT id AS capture_id,camera_id,acquired_at,sha256 FROM webcam_captures
    WHERE owner_id=$1 AND camera_id=$2 AND id=ANY($3::uuid[]) ORDER BY acquired_at,id`,
    [owner, cameraId, [...reviewed.keys()]],
  );
  if (rows.length !== reviewed.size) throw new Error("All reviewed captures must be present and from the same camera.");
  const train = rows.some((frame) => frame.acquired_at.toISOString() < trainBefore && reviewed.get(frame.capture_id) !== "uncertain");
  const test = rows.some((frame) => frame.acquired_at.toISOString() >= trainBefore && reviewed.get(frame.capture_id) !== "uncertain");
  if (!train || !test) throw new Error("Review labeled frames on both sides of the training cutoff.");
  const frames: ColorFrame[] = [];
  for (const frame of rows) {
    const label = reviewed.get(frame.capture_id);
    if (!label) throw new Error("Missing reviewed label.");
    const data = await image(db, frame);
    const evidence = classifyColors(await decodeColorImage(data.bytes), regions).evidence;
    frames.push({ sha256: frame.sha256, capturedAt: frame.acquired_at.toISOString(), label, evidence });
  }
  return { cameraId, regions, ...backtestColors({ frames, target, trainBefore, ...(candidate ? { candidate } : {}) }) };
}
async function main() {
  const [command, a, b, c, ...rest] = process.argv.slice(2);
  if (rest.length || !((command === "prepare" && a && b && c) || (command === "run" && a && !b && !c)))
    throw new Error("Usage: webcam:backtest prepare CAMERA_ID TRAIN_BEFORE_ISO OUTPUT_DIR | run CONFIG.json");
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    const result = command === "prepare" ? await prepare(db, camera(a), iso(b), c ?? "") : await run(db, await readConfig(a ?? ""));
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Webcam backtest failed.");
  process.exitCode = 1;
});
