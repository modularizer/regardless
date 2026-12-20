/** Browser-only private camera archive: write bytes before displaying or analyzing a frame. */
import { captureSlotMs, parseWebcamFile, parseWebcamLink, type Camera } from "../webcams/capture-domain.js";
import { inspectImageDimensions, webcamMaxBytes } from "../webcams/image-dimensions.js";
import { classifyColors, type ColorRaster } from "../webcam-classification/color-domain.js";
import { parseColorRegions } from "../webcam-classification/color-regions.js";
import { ClassificationError, parseClassification, uuidPattern } from "../webcam-classification/contract.js";
import { measurementsFromTranscript } from "../webcam-classification/ocr-domain.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { dateInZone, shiftDay, validDay } from "../weather/model.js";
import { locationKey } from "../archive/location-key.js";
import { webcamTranscript } from "./webcam-ocr.js";

import { receiptPageSize, type Cursor } from "../sync/archive-sync.js";
import { encodeWebcamImage, normalizeWebcamAnalysis, planWebcamMerge, webcamBytes, webcamDigest,
  type WebcamFrame as Frame, type WebcamAnalysis as Recording, type WebcamCopy, type WebcamSyncResult } from "../sync/webcam.js";

type Packet = { frame: Frame; blob: Blob };
let opening: Promise<IDBDatabase> | undefined;
const dbName = "regardless-browser-webcams";
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const get = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
function open() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("Close the other camera tab to open the archive.")); };
    request.onupgradeneeded = () => {
      const db = request.result, captures = db.createObjectStore("captures", { keyPath: "id" });
      captures.createIndex("time", "acquiredAt");
      captures.createIndex("slot", ["camera", "slot"], { unique: true });
      db.createObjectStore("images");
      db.createObjectStore("recordings", { keyPath: ["captureId", "classifier", "version"] }).createIndex("capture", "captureId");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
  }).catch(error => { opening = undefined; throw error; });
}
async function transaction<T>(names: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>) {
  const tx = (await open()).transaction(names, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The camera archive write stopped."));
  });
  void done.catch(() => {});
  try { const value = await work(tx); await done; return value; }
  catch (error) {
    try { tx.abort(); } catch (cause) {
      if (!(cause instanceof DOMException) || cause.name !== "InvalidStateError") throw cause;
    }
    await done.catch(() => {});
    throw error;
  }
}
const cooldown = () => new ClassificationError("This camera already has a capture in the current 10-minute slot.", 409);
const idOf = (id: unknown) => {
  if (typeof id !== "string" || !uuidPattern.test(id)) throw new ClassificationError("Invalid webcam frame ID.", 404);
  return id;
};
async function saveFrame(camera: Camera, bytes: Uint8Array, mime?: string) {
  const image = inspectImageDimensions(bytes, mime);
  const owned = Uint8Array.from(bytes);
  const sha256 = await webcamDigest(owned);
  const now = new Date();
  const frame: Frame = {
    id: crypto.randomUUID(), camera: camera.id, label: camera.label, credit: camera.credit, acquiredAt: now.toISOString(),
    slot: Math.floor(+now / captureSlotMs), sha256, width: image.width, height: image.height, latitude: camera.latitude,
    longitude: camera.longitude, sourceKind: camera.source.kind,
  };
  await transaction(["images", "captures"], "readwrite", async tx => {
    const existing = await get(tx.objectStore("captures").index("slot").getKey([frame.camera, frame.slot]));
    if (existing !== undefined) throw cooldown();
    const images = tx.objectStore("images");
    if (await get(images.getKey(sha256)) === undefined) await get(images.add(new Blob([owned], { type: image.mime }), sha256));
    await get(tx.objectStore("captures").add(frame));
  });
  return frame;
}
async function packet(value: unknown): Promise<Packet> {
  const id = idOf(value);
  return transaction(["images", "captures"], "readonly", async tx => {
    const frame: Frame | undefined = await get(tx.objectStore("captures").get(id));
    if (!frame) throw new ClassificationError("The camera frame was not found.", 404);
    const blob: Blob | undefined = await get(tx.objectStore("images").get(frame.sha256));
    if (!blob) throw new ClassificationError("The archived image could not be read.", 503);
    return { frame, blob };
  });
}
async function record(frame: Frame, classifier: string, version: string, conditions: Record<string, unknown>) {
  const evidence = { taskId: crypto.randomUUID(), captureId: frame.id, sha256: frame.sha256 };
  const parsed = parseClassification({ schema: 1, ...evidence, ...conditions }, evidence);
  return transaction(["recordings"], "readwrite", async tx => {
    const store = tx.objectStore("recordings");
    const existing: Recording | undefined = await get(store.get([frame.id, classifier, version]));
    if (existing) return { recording: existing, reused: true };
    const recording: Recording = { ...parsed, captureId: frame.id, sha256: frame.sha256, classifier, version,
      method: "deterministic", recordedAt: new Date().toISOString() };
    await get(store.add(recording));
    return { recording, reused: false };
  });
}
async function pixels(blob: Blob): Promise<ColorRaster> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: "none" });
  try {
    const ratio = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * ratio)), height = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!ctx) throw new Error("This browser could not decode the frame.");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4) { rgb[j++] = rgba[i]!; rgb[j++] = rgba[i+1]!; rgb[j++] = rgba[i+2]!; }
    return { width, height, rgb };
  } finally { bitmap.close(); }
}
async function colors(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("captureId" in raw) || !("regions" in raw))
    throw new ClassificationError("Choose a saved frame and calibration regions.");
  const regions = parseColorRegions(raw.regions);
  const { frame, blob } = await packet(raw.captureId);
  const version = "browser-rgb-v1-" + [regions.sky, regions.ground].flatMap(r => [r.x,r.y,r.width,r.height].map(n => Math.round(n * 10000))).join("-");
  const existing: Recording | undefined = await transaction(["recordings"], "readonly",
    tx => get(tx.objectStore("recordings").get([frame.id, "local-colors", version])));
  if (existing) return { recording: existing, reused: true };
  const { sky, snowCover, evidence } = classifyColors(await pixels(blob), regions);
  const percent = (n: number) => Math.round(n * 100);
  const notes = `Color estimate from selected regions (not a weather measurement). Sky: ${percent(evidence.sky.blueFraction)}% blue-like pixels; ground: ${percent(evidence.ground.snowLikeFraction)}% snow-like pixels. ${evidence.scope}`;
  return { ...(await record(frame, "local-colors", version, { result: { sky, snowCover }, notes })), evidence };
}
function near(frame: Frame, latitude: number, longitude: number) {
  const rad = Math.PI / 180;
  return Math.sin((frame.latitude - latitude) * rad / 2) ** 2 +
    Math.cos(frame.latitude * rad) * Math.cos(latitude * rad) * Math.sin((frame.longitude - longitude) * rad / 2) ** 2
    <= Math.sin(50 / 12742) ** 2;
}
async function day(query: URLSearchParams) {
  const lat = query.get("latitude"), lon = query.get("longitude"), date = query.get("date"), timezone = query.get("timezone");
  const latitude = Number(lat), longitude = Number(lon);
  if (!lat?.trim() || !lon?.trim() || !date || !validDay(date) || !timezone || timezone.length > 64)
    throw new ClassificationError("Choose a valid webcam location and date.");
  try { locationKey({ latitude, longitude }); new Intl.DateTimeFormat("en", { timeZone: timezone }); }
  catch { throw new ClassificationError("Choose a valid webcam location and date."); }
  return transaction(["captures"], "readonly", tx => new Promise((resolve, reject) => {
    const bound = IDBKeyRange.bound(shiftDay(date,-1), shiftDay(date,2));
    const cursor = tx.objectStore("captures").index("time").openCursor(bound, "prev");
    const counts = new Map<string, number>();
    const frames: Pick<Frame, "id" | "camera" | "label" | "credit" | "acquiredAt" | "width" | "height">[] = [];
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row || frames.length >= 1200) return resolve(frames);
      const frame: Frame = row.value;
      const count = counts.get(frame.camera) ?? 0;
      if (count < 150 && near(frame, latitude, longitude) && dateInZone(frame.acquiredAt, timezone) === date) {
        const { id, camera, label, credit, acquiredAt, width, height } = frame;
        frames.push({ id, camera, label, credit, acquiredAt, width, height });
        counts.set(camera, count + 1);
      }
      row.continue();
    };
  }));
}
async function resultFor(frame: Frame, mode: "capture" | "ocr" | "both" | "agent", base: URL) {
  const agent = { status: mode === "agent" || mode === "both" ? "unavailable" : "not-requested" };
  let ocr: { status: string; recording?: Recording } = { status: "not-requested" };
  if (mode === "ocr" || mode === "both") {
    try {
      const { blob } = await packet(frame.id);
      const measurements = measurementsFromTranscript(await webcamTranscript(blob, base));
      ocr = measurements.length
        ? { status: "recorded", recording: (await record(frame, "browser-tesseract", "visible-measurements-v1", { measurements })).recording }
        : { status: "no-readings" };
    } catch { ocr = { status: "unavailable" }; }
  }
  return { captureId: frame.id, acquiredAt: frame.acquiredAt, sha256: frame.sha256, ocr, agent };
}
const postRoutes = ["analyzeWebcamLink", "importBrowserWebcam", "analyzeWebcamColors"];
export async function handleBrowserWebcam(route: string, url: URL, request: Request, base: URL): Promise<Response | undefined> {
  if (!(route === "getWebcamDay" || route === "webcamClassifications" || route.startsWith("webcamImage/") || postRoutes.includes(route)))
    return undefined;
  try {
    if (route === "getWebcamDay" && request.method === "GET") return json(await day(url.searchParams));
    if (route === "webcamClassifications" && request.method === "GET") {
      const id = idOf(url.searchParams.get("id"));
      const recordings = await transaction(["recordings"], "readonly",
        tx => get(tx.objectStore("recordings").index("capture").getAll(id, 50)));
      return json({ classifications: recordings });
    }
    if (route.startsWith("webcamImage/") && request.method === "GET") {
      const { blob } = await packet(route.slice("webcamImage/".length));
      return new Response(blob, { headers: { "Cache-Control": "no-store", "Content-Type": blob.type, "X-Content-Type-Options": "nosniff" } });
    }
    if (request.method !== "POST" || !postRoutes.includes(route)) return json({ error: "This webcam action does not support that method." }, 405);
    if (request.headers.get("x-regardless-local") !== "1") return json({ error: "Use the local camera controls." }, 403);
    if (route === "importBrowserWebcam") {
      const raw = Object.fromEntries(url.searchParams);
      const { camera, mode } = parseWebcamFile({ ...raw, permissionConfirmed: raw.permissionConfirmed === "true",
        latitude: raw.latitude?.trim() ? Number(raw.latitude) : NaN, longitude: raw.longitude?.trim() ? Number(raw.longitude) : NaN });
      const mime = request.headers.get("Content-Type") ?? "";
      if (!request.body || (mime !== "image/png" && mime !== "image/jpeg")) throw new ClassificationError("Import a JPEG or PNG still.");
      const frame = await saveFrame(camera, await boundedBytes(request.body, webcamMaxBytes), mime);
      return json(await resultFor(frame, mode, base), 201);
    }
    if (!request.body || request.headers.get("content-type")?.split(";")[0] !== "application/json")
      throw new ClassificationError("Expected a JSON webcam request.", 415);
    let input: unknown;
    try { input = JSON.parse(new TextDecoder().decode(await boundedBytes(request.body, 16_384))); }
    catch { throw new ClassificationError("This camera request is too large or malformed."); }
    if (route === "analyzeWebcamColors") return json(await colors(input), 201);
    const { camera, source, mode } = parseWebcamLink(input);
    const found = await transaction(["captures"], "readonly",
      tx => get(tx.objectStore("captures").index("slot").getKey([camera.id, Math.floor(Date.now() / captureSlotMs)])));
    if (found !== undefined) throw cooldown();
    let frame;
    try {
      const response = await fetch(source, { mode: "cors", credentials: "omit", redirect: "error", cache: "no-store",
        referrerPolicy: "no-referrer", signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]) });
      const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (response.status !== 200 || !response.body || (mime !== "image/jpeg" && mime !== "image/png"))
        throw new Error("Expected one direct JPEG or PNG still.");
      frame = await saveFrame(camera, await boundedBytes(response.body, webcamMaxBytes), mime);
    } catch (error) {
      if (error instanceof ClassificationError || (error instanceof DOMException && error.name === "QuotaExceededError")) throw error;
      throw new ClassificationError("This snapshot was not readable from the browser. Check the image link and CORS, or import an image file you have permission to save.", 502);
    }
    return json(await resultFor(frame, mode, base), 201);
  } catch (error) {
    if (error instanceof ClassificationError) return json({ error: error.message }, error.status);
    if (error instanceof DOMException && error.name === "QuotaExceededError") return json({ error: "Browser storage is full. The frame was not saved." }, 507);
    return json({ error: "The camera operation could not finish in this browser." }, 422);
  }
}

/** Used only by the UI's explicit, authenticated primary-profile transfer. */
export const browserWebcamPort = {
  list: (after: Cursor) => transaction(["captures"], "readonly", tx => new Promise<{ ids: string[]; after: Cursor }>((resolve, reject) => {
    const cursor = tx.objectStore("captures").openKeyCursor(after ? IDBKeyRange.lowerBound(after,true) : undefined);
    const ids: string[] = [];
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) return resolve({ ids, after: null });
      if (ids.length >= receiptPageSize) return resolve({ ids, after: ids.at(-1) ?? null });
      ids.push(String(current.primaryKey));
      current.continue();
    };
  })),
  async read(id: string): Promise<WebcamCopy | null> {
    const result = await transaction<{ frame: Frame; blob: Blob; mime: WebcamCopy["image"]["mime"]; analyses: Recording[] } | null>(
      ["captures","images","recordings"],"readonly",async tx => {
      const frame: Frame | undefined = await get(tx.objectStore("captures").get(id));
      if (!frame) return null;
      const blob: Blob | undefined = await get(tx.objectStore("images").get(frame.sha256));
      if (!blob || (blob.type !== "image/jpeg" && blob.type !== "image/png")) return null;
      const items: Recording[] = await get(tx.objectStore("recordings").index("capture").getAll(id,25));
      return { frame, blob, mime: blob.type, analyses: items.map(item => normalizeWebcamAnalysis(item,frame)) };
    });
    return result ? { frame: result.frame, analyses: result.analyses,
      image: encodeWebcamImage(new Uint8Array(await result.blob.arrayBuffer()),result.mime) } : null;
  },
  async accept(incoming: WebcamCopy): Promise<WebcamSyncResult> {
    const f = incoming.frame;
    const image = new Blob([Uint8Array.from(webcamBytes(incoming.image))], { type: incoming.image.mime });
    return transaction(["captures","images","recordings"],"readwrite",async tx => {
      const captures = tx.objectStore("captures"), recordings = tx.objectStore("recordings");
      const frame: Frame | undefined = await get(captures.get(f.id));
      const slot = await get(captures.index("slot").getKey([f.camera,f.slot]));
      const analyses: Recording[] = frame ? await get(recordings.index("capture").getAll(f.id,25)) : [];
      const merge = planWebcamMerge(frame ? { frame, analyses } : null,incoming,slot !== undefined);
      if (merge.result === "conflict" || merge.result === "exists") return merge.result;
      if (merge.result === "inserted") {
        const images = tx.objectStore("images");
        if (await get(images.getKey(f.sha256)) === undefined) await get(images.add(image,f.sha256));
        await get(captures.add(f));
      }
      for (const analysis of merge.analyses) await get(recordings.add(analysis));
      return merge.result;
    });
  },
};
