/** IndexedDB adapter for user-authorized, georeferenced radar and satellite frames. */
import {
  rasterCoverage, rasterDisplay, rasterFrameLimit, rasterId, rasterManifest, validateRasterCapture, validateRasterQuery,
  type RasterMetadata, type RasterQuery,
} from "../environment/raster-domain.js";
import {
  cloudForecastIndex, cloudForecastRequest, cloudLayer, radarRequest, rasterFeedMetadata, rasterFeedPlan, satelliteIndex, satelliteRequest,
} from "../environment/raster-feeds.js";
import { shiftDay } from "../weather/model.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { snapshotUrl } from "../webcams/capture-domain.js";
import { inspectImageDimensions, webcamMaxBytes } from "../webcams/image-dimensions.js";
import { webcamDigest } from "../sync/webcam.js";

import { receiptPageSize, type Cursor, type ReceiptIndex } from "../sync/archive-sync.js";
import { rasterCopy, rasterIdentity, sameRasterReceipt, type RasterReceipt, type RasterSyncResult } from "../sync/raster.js";

type Frame = RasterReceipt & { identity: string };
let database: Promise<IDBDatabase> | undefined;
const maxBatchBytes = 24 * 1024 * 1024;
const maxManifestBytes = 96 * 1024;

function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("regardless-browser-rasters", 1);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("Close the other archive tab and try again.")); };
    request.onupgradeneeded = () => {
      const frames = request.result.createObjectStore("frames", { keyPath: "id" });
      frames.createIndex("identity", "identity", { unique: true });
      frames.createIndex("time", ["validAt", "issuedOrder", "productId", "retrievedAt", "id"]);
      request.result.createObjectStore("images");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = db.onclose = () => { db.close(); database = undefined; };
      resolve(db);
    };
  }).catch(error => { database = undefined; throw error; });
}

const read = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transaction<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>) {
  const tx = (await open()).transaction(["frames", "images"], mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The imagery archive transaction stopped."));
  });
  void done.catch(() => {});
  try { const result = await work(tx); await done; return result; }
  catch (error) {
    try { tx.abort(); } catch (cause) {
      if (!(cause instanceof DOMException) || cause.name !== "InvalidStateError") throw cause;
    }
    await done.catch(() => {});
    throw error;
  }
}

async function fetchImage(url: URL, deadline: AbortSignal, timeout = 8_000) {
  try {
    const response = await fetch(url, { mode: "cors", credentials: "omit", redirect: "error", cache: "no-store",
      referrerPolicy: "no-referrer", signal: AbortSignal.any([deadline, AbortSignal.timeout(timeout)]) });
    const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (response.status !== 200 || !response.body || (mime !== "image/png" && mime !== "image/jpeg"))
      throw new Error("Expected one readable PNG or JPEG.");
    const bytes = await boundedBytes(response.body, webcamMaxBytes);
    return { bytes: Uint8Array.from(bytes), mime };
  } catch {
    throw new Error("An image could not be read directly. Check the HTTPS link and CORS, or import the saved image file.");
  }
}

async function importFrames(form: FormData, signal: AbortSignal) {
  const manifest = form.getAll("manifest");
  if (manifest.length !== 1 || !(manifest[0] instanceof File) || manifest[0].size > maxManifestBytes)
    throw new Error("Choose one imagery manifest (JSON, up to 96 KB).");
  const parts = form.getAll("frame");
  const approvals = form.getAll("origin");
  if (parts.length > 32 || approvals.length > 32 || [...form.keys()].some(key => !["manifest", "frame", "origin"].includes(key)))
    throw new Error("Choose a batch of up to 32 image sources.");
  const sources = new Set(approvals);
  const files = new Map<string, File>();
  for (const part of parts) {
    if (!(part instanceof File) || !part.size || part.size > webcamMaxBytes || files.has(part.name))
      throw new Error("Images need distinct names and must be no larger than 3 MiB each.");
    files.set(part.name, part);
  }
  const rows = rasterManifest(JSON.parse(await manifest[0].text()));
  const selected = new Set<string>(), origins = new Set<string>();
  const plan = rows.map(({ metadata, file, url }) => {
    if (typeof file === "string" && url == null && !/[\\/\u0000-\u001f]/.test(file)) {
      const image = files.get(file);
      if (!image) throw new Error("A manifest image was not selected.");
      selected.add(file);
      return { metadata, source: { kind: "file" as const, image } };
    }
    if (file == null && typeof url === "string") {
      const remote = snapshotUrl(url);
      if (!sources.has(remote.origin)) throw new Error("Approve the image origins before capture.");
      origins.add(remote.origin);
      return { metadata, source: { kind: "https" as const, url: remote } };
    }
    throw new Error("Each entry needs one selected filename or public HTTPS image URL.");
  });
  if (origins.size !== sources.size) throw new Error("Approved origins must exactly match the imagery manifest.");
  if (selected.size !== files.size) throw new Error("Some selected images are not listed in the manifest.");
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
  const decoded = new Map<string, { bytes: Uint8Array<ArrayBuffer>; sha256: string; info: ReturnType<typeof inspectImageDimensions>; retrievedAt: string }>();
  const prepared: { frame: Frame; bytes: Uint8Array<ArrayBuffer>; mime: "image/png" | "image/jpeg" }[] = [];
  let bytesRead = 0;
  // Reject future measurements and future issue times before any remote request.
  const batchStart = new Date().toISOString();
  for (const { metadata } of plan) validateRasterCapture(metadata, { mime: "image/png" }, batchStart);
  for (const { metadata, source } of plan) {
    deadline.throwIfAborted();
    const key = source.kind === "file" ? "file:" + source.image.name : source.url.href;
    let contents = decoded.get(key);
    if (!contents) {
      const { bytes, mime } = source.kind === "file"
        ? { bytes: new Uint8Array(await source.image.arrayBuffer()), mime: source.image.type || undefined }
        : await fetchImage(source.url, deadline);
      bytesRead += bytes.byteLength;
      if (bytesRead > maxBatchBytes) throw new Error("An imagery import must fit within 24 MiB.");
      contents = { bytes, info: inspectImageDimensions(bytes, mime), sha256: await webcamDigest(bytes), retrievedAt: new Date().toISOString() };
      decoded.set(key, contents);
    }
    const { bytes, info, sha256, retrievedAt } = contents;
    validateRasterCapture(metadata, info, retrievedAt);
    const frame = receipt(metadata, source.kind, info, sha256, retrievedAt);
    prepared.push({ frame, bytes, mime: info.mime });
  }
  deadline.throwIfAborted();
  return transaction("readwrite", async tx => {
    let inserted = 0;
    for (const { frame, bytes, mime } of prepared) {
      if (await putFrame(tx, frame, bytes, mime) === "inserted") inserted += 1;
    }
    return { inserted, existing: prepared.length - inserted };
  });
}

function receipt(metadata: RasterMetadata, sourceKind: Frame["sourceKind"], dimensions: { width: number; height: number },
  sha256: string, retrievedAt: string): Frame {
  const { width, height } = dimensions;
  return { ...metadata, width, height, retrievedAt, sha256, identity: rasterIdentity(metadata, sha256), id: crypto.randomUUID(), sourceKind };
}

async function feedCatalog(index: URL, deadline: AbortSignal) {
  const r = await fetch(index, { mode: "cors", credentials: "omit", redirect: "error", cache: "no-store",
    referrerPolicy: "no-referrer", signal: AbortSignal.any([deadline, AbortSignal.timeout(24_000)]) });
  if (!r.ok || !r.body) throw new Error();
  return { mime: r.headers.get("content-type") ?? "", text: new TextDecoder().decode(await boundedBytes(r.body, 128_000)) };
}

async function cloudCatalog(deadline: AbortSignal) {
  try {
    const { mime, text } = await feedCatalog(cloudForecastIndex(), deadline);
    if (!/^(text\/xml|application\/(xml|vnd\.ogc\.wms_xml))(?:;|$)/i.test(mime) || /<!DOCTYPE/i.test(text)) throw new Error();
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.documentElement.localName !== "WMS_Capabilities") throw new Error();
    const layer = Array.from(doc.getElementsByTagNameNS("*", "Layer")).find(node =>
      Array.from(node.children).some(child => child.localName === "Name" && child.textContent === cloudLayer));
    const dimension = (name: string) => {
      const found = Array.from(layer?.children ?? []).find(node => node.localName === "Dimension" && node.getAttribute("name") === name);
      if (!found?.textContent || found.getAttribute("nearestValue") !== "0") throw new Error();
      return found.textContent;
    };
    return { times: dimension("time"), runs: dimension("reference_time") };
  } catch { throw new Error("GeoMet’s exact-run catalog couldn’t be read directly. Try again or open your saved imagery."); }
}

async function plannedFrame(plan: ReturnType<typeof rasterFeedPlan>, deadline: AbortSignal) {
  if (plan.feed === "cloud-forecast") return cloudForecastRequest(plan, await cloudCatalog(deadline));
  let catalog: unknown;
  if (plan.feed === "satellite") {
    try {
      const { mime, text } = await feedCatalog(satelliteIndex(plan), deadline);
      if (!mime.includes("application/json")) throw new Error();
      catalog = JSON.parse(text);
    } catch { throw new Error("NOAA’s satellite catalog couldn’t be read directly. Try again or open your saved imagery."); }
  }
  const { observed, image } = plan.feed === "radar" ? radarRequest(plan) : satelliteRequest(plan, catalog);
  return { metadata: rasterFeedMetadata(plan, observed), image };
}

async function captureFeed(input: unknown, signal: AbortSignal) {
  const plan = rasterFeedPlan(input);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(50_000)]);
  const { metadata, image } = await plannedFrame(plan, deadline);
  const { bytes, mime } = await fetchImage(image, deadline, 24_000);
  const info = inspectImageDimensions(bytes, mime);
  if (info.mime !== "image/png" || info.width !== 640 || info.height !== 420)
    throw new Error("The source returned an unexpected image size or format.");
  const retrievedAt = new Date().toISOString();
  validateRasterCapture(metadata, info, retrievedAt);
  const frame = receipt(metadata, "https", info, await webcamDigest(bytes), retrievedAt);
  signal.throwIfAborted();
  return transaction("readwrite", async tx => {
    const result = await putFrame(tx, frame, bytes, info.mime);
    if (result === "conflict") throw new Error("This image conflicts with a saved frame.");
    const id = result === "inserted" ? frame.id : String(await read(tx.objectStore("frames").index("identity").getKey(frame.identity)));
    return { id, existing: result === "exists" };
  });
}

async function putFrame(
  tx: IDBTransaction, frame: Frame, bytes: Uint8Array, mime: "image/png" | "image/jpeg",
): Promise<RasterSyncResult> {
  const frames = tx.objectStore("frames"), images = tx.objectStore("images");
  const prior: Frame | undefined = await read(frames.get(frame.id));
  if (prior) return sameRasterReceipt(prior, frame) ? "exists" : "conflict";
  if (await read(frames.index("identity").getKey(frame.identity)) !== undefined) return "exists";
  if (await read(images.getKey(frame.sha256)) === undefined)
    await read(images.add(new Blob([Uint8Array.from(bytes)], { type: mime }), frame.sha256));
  await read(frames.add({ ...frame, issuedOrder: frame.issuedAt ?? "~" }));
  return "inserted";
}

export const browserRasterPort = {
  list: (after: Cursor) => transaction("readonly", async tx => {
    const rows = await read(tx.objectStore("frames").getAllKeys(after ? IDBKeyRange.lowerBound(after, true) : undefined, receiptPageSize + 1));
    const ids = rows.slice(0, receiptPageSize).map(String);
    return { ids, after: rows.length > receiptPageSize ? ids.at(-1) ?? null : null } satisfies ReceiptIndex;
  }),
  async read(id: string) {
    const packet = await transaction("readonly", async tx => {
      const frame: Frame | undefined = await read(tx.objectStore("frames").get(id));
      if (!frame) return null;
      const image: Blob | undefined = await read(tx.objectStore("images").get(frame.sha256));
      return image && (image.type === "image/png" || image.type === "image/jpeg")
        ? { frame, image, mime: image.type } as const : null;
    });
    return packet ? rasterCopy(packet.frame, new Uint8Array(await packet.image.arrayBuffer()), packet.mime) : null;
  },
  accept: (frame: RasterReceipt, bytes: Uint8Array, mime: "image/png" | "image/jpeg") =>
    transaction("readwrite", tx => putFrame(tx, { ...frame, identity: rasterIdentity(frame, frame.sha256) }, bytes, mime)),
};

async function day(params: URLSearchParams) {
  const lat = params.get("latitude"), lon = params.get("longitude");
  if (!lat?.trim() || !lon?.trim()) throw new Error("Choose a location.");
  const query: RasterQuery = { latitude: Number(lat), longitude: Number(lon), date: params.get("date") ?? "", timezone: params.get("timezone") ?? "" };
  validateRasterQuery(query);
  const bounds = IDBKeyRange.bound([shiftDay(query.date, -1)], [shiftDay(query.date, 2)], false, true);
  const localDay = new Intl.DateTimeFormat("sv-SE", { timeZone: query.timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  return transaction("readonly", tx => new Promise<ReturnType<typeof rasterDisplay>[]>((resolve, reject) => {
    const cursor = tx.objectStore("frames").index("time").openCursor(bounds);
    const frames: ReturnType<typeof rasterDisplay>[] = [];
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row || frames.length >= rasterFrameLimit) return resolve(frames);
      const frame: Frame = row.value;
      if (rasterCoverage(frame.bbox, query) && localDay.format(new Date(frame.validAt)) === query.date) {
        const { id, width, height, retrievedAt } = frame;
        frames.push(rasterDisplay(frame, { id, width, height, retrievedAt }));
      }
      row.continue();
    };
  }));
}

const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });

export async function handleBrowserRaster(route: string, url: URL, request: Request): Promise<Response | undefined> {
  if (route === "getRasterDay" && request.method === "GET") {
    try { return json(await day(url.searchParams)); }
    catch (error) { return json({ error: error instanceof Error ? error.message : "The imagery archive is unavailable." }, 422); }
  }
  if (route.startsWith("rasterImage/") && request.method === "GET") {
    const id = route.slice("rasterImage/".length);
    if (!rasterId.test(id)) return json({ error: "Image not found." }, 404);
    try {
      const image = await transaction("readonly", async tx => {
        const frame: Frame | undefined = await read(tx.objectStore("frames").get(id));
        return frame && await read<Blob | undefined>(tx.objectStore("images").get(frame.sha256));
      });
      return image ? new Response(image, { headers: { ...headers, "Content-Type": image.type } })
        : json({ error: "Image not found." }, 404);
    } catch { return json({ error: "The saved image could not be read." }, 503); }
  }
  if (route === "captureBrowserRaster") {
    if (request.method !== "POST") return json({ error: "This requires an explicit capture request." }, 405);
    if (request.headers.get("x-regardless-local") !== "1") return json({ error: "Use the local imagery controls." }, 403);
    if (!request.body || request.headers.get("content-type")?.split(";")[0] !== "application/json")
      return json({ error: "Choose a built-in imagery feed." }, 415);
    try {
      const data: unknown = JSON.parse(new TextDecoder().decode(await boundedBytes(request.body, 2048)));
      return json(await captureFeed(data, request.signal), 201);
    } catch (error) {
      if (error instanceof DOMException && error.name === "QuotaExceededError") return json({ error: "Browser storage is full. No image was saved." }, 507);
      return json({ error: error instanceof Error ? error.message : "Couldn’t save this image." }, 422);
    }
  }
  if (route !== "importBrowserRaster") return undefined;
  if (request.method !== "POST") return json({ error: "This action requires an upload." }, 405);
  if (request.headers.get("x-regardless-local") !== "1") return json({ error: "Use the local imagery controls." }, 403);
  const contentType = request.headers.get("content-type");
  if (!request.body || !contentType?.startsWith("multipart/form-data;"))
    return json({ error: "Choose a manifest and image files." }, 415);
  let bytes;
  try { bytes = await boundedBytes(request.body, maxBatchBytes); }
  catch { return json({ error: "An imagery import must fit within 24 MiB." }, 413); }
  try {
    const form = await new Response(Uint8Array.from(bytes), { headers: { "Content-Type": contentType } }).formData();
    return json(await importFrames(form, request.signal), 201);
  } catch (error) {
    if (error instanceof DOMException && error.name === "QuotaExceededError")
      return json({ error: "Browser storage is full. No frames from this batch were saved." }, 507);
    return json({ error: error instanceof Error ? error.message : "This imagery batch could not be imported." }, 422);
  }
}
