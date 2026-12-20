/** Owner-only capture command for authorized HTTPS snapshots or camera-produced files. */
import { readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { locationKey } from "../archive/snapshots.js";
import { Database } from "../storage/database.js";
import { items, numberOrNull, record } from "../weather/model.js";
import { cameraIdPattern, captureDue, saveImage } from "./archive.js";
import type { Camera } from "./archive.js";
import { fileSnapshot, remoteSnapshot, snapshotUrl } from "./source.js";

const path = process.argv[2];
if (!path) throw new Error("Usage: npm run webcam:collect -- /path/to/cameras.json");
if ((await stat(path)).size > 16_384) throw new Error("Camera list is too large");
const rows = items(JSON.parse(await readFile(path, "utf8")));
if (!rows.length || rows.length > 8) throw new Error("Configure one to eight cameras");
const seen = new Set<string>();
const cameras = rows.map((row): Camera => {
  const { id, label, credit, latitude, longitude, permissionConfirmed, url, file } = record(row);
  const lat = numberOrNull(latitude),
    lon = numberOrNull(longitude);
  if (
    typeof id !== "string" ||
    !cameraIdPattern.test(id) ||
    seen.has(id) ||
    typeof label !== "string" ||
    !label.trim() ||
    label.length > 100 ||
    typeof credit !== "string" ||
    !credit.trim() ||
    credit.length > 160 ||
    lat === null ||
    lon === null ||
    permissionConfirmed !== true
  )
    throw new Error("Each camera needs a unique ID, label, credit, coordinates, and confirmed recording permission");
  locationKey({ latitude: lat, longitude: lon });
  seen.add(id);
  if ((typeof url === "string") === (typeof file === "string")) throw new Error("Choose either url or file for each camera");
  const base = { id, label: label.trim(), credit: credit.trim(), latitude: lat, longitude: lon };
  if (typeof file === "string" && file.trim()) return { ...base, source: { kind: "file", path: resolve(dirname(path), file) } };
  if (typeof url === "string") return { ...base, source: { kind: "https", url: snapshotUrl(url) } };
  throw new Error("Camera file is empty");
});

const db = new Database(process.env.DATABASE_URL ?? "");
let captured = 0,
  skipped = 0,
  failed = 0;
try {
  for (const camera of cameras) {
    try {
      if (!(await captureDue(db, camera))) {
        skipped++;
        continue;
      }
      const image = camera.source.kind === "https" ? await remoteSnapshot(camera.source.url) : await fileSnapshot(camera.source.path);
      if (await saveImage(db, camera, image)) captured++;
      else skipped++;
    } catch (error) {
      failed++;
      console.error(camera.id + ": " + (error instanceof Error ? error.message : "Capture failed"));
    }
  }
} finally {
  await db.close();
}
console.log(JSON.stringify({ captured, skipped, failed }));
if (failed) process.exitCode = 1;
