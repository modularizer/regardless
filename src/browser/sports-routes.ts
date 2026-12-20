/** The same trail report API on the browser archive. Tracks and photos stay on this device. */
import { receiptPageSize, type Cursor } from "../sync/archive-sync.js";
import { compareTrailReplica, encodeTrailPhoto, trailPhotoBytes, type TrailReplica } from "../sync/trails.js";
import { stripPrivatePhotoMetadata } from "../personal-weather/photo-metadata.js";
import { checkSportsReportTime, fullSportsReport, parseSportsQuery, parseSportsReport,
  SportsReportError, sportsReportId, summarizeSportsReport, type Report } from "../sports/store-domain.js";
import { isProfileId, primaryProfileId } from "../storage/household-domain.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { webcamMaxBytes } from "../webcams/image-dimensions.js";
import { localPersonal } from "./personal-store.js";

interface Stored { owner: string; id: string; payload: Report; time: string; saved: string }
interface Photo { owner: string; id: string; blob: Blob; checksum: string }
const dbName = "regardless-browser-trails";
const photoHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
let connection: Promise<IDBDatabase> | undefined;

function open() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    let blocked = false;
    req.onblocked = () => { blocked = true; reject(new Error("Another tab is blocking the trail archive.")); };
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("reports", { keyPath: ["owner", "id"] }).createIndex("timeline", ["owner", "time", "saved", "id"]);
      db.createObjectStore("photos", { keyPath: ["owner", "id"] });
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => { db.close(); connection = undefined; };
      resolve(db);
    };
  }).catch(error => { connection = undefined; throw error; });
}
const get = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
async function run<T>(names: string[], mode: IDBTransactionMode, act: (tx: IDBTransaction) => Promise<T>) {
  const tx = (await open()).transaction(names, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The trail archive transaction stopped."));
  });
  void done.catch(() => {});
  try {
    const result = await act(tx);
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch (cause) {
      if (!(cause instanceof DOMException) || cause.name !== "InvalidStateError") throw cause;
    }
    await done.catch(() => {});
    throw error;
  }
}
const complete = (value: Stored) => fullSportsReport({ payload: value.payload, recorded_at: new Date(value.saved) });
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
async function ownerFrom(request: Request, url: URL, photo: boolean) {
  const header = request.headers.get("x-regardless-profile"), query = photo ? url.searchParams.get("profile") : null;
  if (header && query && header !== query) throw new SportsReportError("Profile selections do not agree.");
  const owner = header ?? query ?? primaryProfileId;
  if (!isProfileId(owner) || (owner !== primaryProfileId && !(await localPersonal.profiles()).profiles.some(profile => profile.id === owner)))
    throw new SportsReportError("That household profile is not available.", 404);
  return owner;
}
async function list(owner: string, query: unknown) {
  const { sport, kind, from, to } = parseSportsQuery(query);
  return run(["reports"], "readonly", tx => new Promise((resolve, reject) => {
    const cursor = tx.objectStore("reports").index("timeline").openCursor(
      IDBKeyRange.bound([owner, from ?? ""], [owner, to ?? "\uffff"], false, true), "prev");
    const rows: Stored[] = [];
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current || rows.length > 100) {
        return resolve({ reports: rows.slice(0, 100).map(row => ({ ...summarizeSportsReport(row.payload), recordedAt: row.saved })),
          truncated: rows.length > 100 });
      }
      const value: Stored = current.value;
      if ((!sport || value.payload.sport === sport) && (!kind || value.payload.kind === kind)) rows.push(value);
      current.continue();
    };
  }));
}
async function save(owner: string, report: Report) {
  return run(["reports"], "readwrite", async tx => {
    const store = tx.objectStore("reports");
    const prior: Stored | undefined = await get(store.get([owner, report.id]));
    if (prior) {
      if (JSON.stringify(prior.payload) !== JSON.stringify(report))
        throw new SportsReportError("That ID is already used by a different report.", 409);
      return complete(prior);
    }
    checkSportsReportTime(report);
    const stored: Stored = { owner, id: report.id, payload: report, time: report.occurredAt, saved: new Date().toISOString() };
    await get(store.add(stored));
    return complete(stored);
  });
}
async function checksumBytes(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function savePhoto(owner: string, id: string, request: Request) {
  const mime = request.headers.get("content-type");
  if (!request.body || (mime !== "image/png" && mime !== "image/jpeg"))
    throw new SportsReportError("Choose a valid JPEG or PNG photo under 3 MiB.", 415);
  let bytes: Uint8Array;
  try {
    bytes = stripPrivatePhotoMetadata(await boundedBytes(request.body, webcamMaxBytes), mime);
  } catch {
    throw new SportsReportError("Choose a valid JPEG or PNG photo under 3 MiB.");
  }
  const payload = Uint8Array.from(bytes);
  const checksum = await checksumBytes(payload);
  return run(["reports", "photos"], "readwrite", async tx => {
    if (!await get(tx.objectStore("reports").getKey([owner, id])))
      throw new SportsReportError("Save the trail report before adding its photo.", 404);
    const store = tx.objectStore("photos");
    const prior: Photo | undefined = await get(store.get([owner, id]));
    if (prior && prior.checksum !== checksum) throw new SportsReportError("This report already has an archived photo.", 409);
    if (!prior) await get(store.add({ owner, id, checksum, blob: new Blob([payload], { type: mime }) } satisfies Photo));
    return { hasPhoto: true };
  });
}

export async function handleBrowserSports(route: string, url: URL, request: Request): Promise<Response | undefined> {
  const [name, param, extra] = route.split("/");
  if (!name || extra !== undefined || !["sportsReports", "sportsReport", "sportsPhoto", "saveSportsReport", "uploadSportsPhoto"].includes(name))
    return undefined;
  try {
    request.signal.throwIfAborted();
    const owner = await ownerFrom(request, url, name === "sportsPhoto");
    const read = request.method === "GET";
    if (read && name === "sportsReports" && param === undefined) return json(await list(owner, Object.fromEntries(url.searchParams)));
    if (read && name === "sportsReport") {
      const id = sportsReportId(param);
      const found = await run(["reports", "photos"], "readonly", async tx => {
        const [report, photo] = await Promise.all([get(tx.objectStore("reports").get([owner, id])), get(tx.objectStore("photos").getKey([owner, id]))]);
        return report ? { ...complete(report as Stored), hasPhoto: photo !== undefined } : null;
      });
      return found ? json(found) : json({ error: "This trail report was not found." }, 404);
    }
    if (read && name === "sportsPhoto") {
      const id = sportsReportId(param);
      const photo: Photo | undefined = await run(["photos"], "readonly", tx => get(tx.objectStore("photos").get([owner, id])));
      return photo ? new Response(photo.blob, { headers: { ...photoHeaders, "Content-Type": photo.blob.type } })
        : json({ error: "This trail photo was not found." }, 404);
    }
    if (request.method !== "POST" || param !== undefined || !["saveSportsReport", "uploadSportsPhoto"].includes(name))
      return json({ error: "That method is not supported." }, 405);
    if (request.headers.get("x-regardless-local") !== "1") return json({ error: "Only the local dashboard can save trail reports." }, 403);
    if (name === "uploadSportsPhoto") return json(await savePhoto(owner, sportsReportId(url.searchParams.get("id")), request), 201);
    const mime = request.headers.get("content-type")?.split(";")[0]?.trim();
    if (!request.body || (mime !== "application/json" && mime !== "application/vnd.regardless.sports+json"))
      throw new SportsReportError("Expected a JSON trail report.", 415);
    let bytes: Uint8Array;
    try { bytes = await boundedBytes(request.body, 896 * 1024); }
    catch { throw new SportsReportError("The report is too large.", 413); }
    let value: unknown;
    try { value = JSON.parse(new TextDecoder().decode(bytes)); }
    catch { throw new SportsReportError("Invalid trail report JSON."); }
    request.signal.throwIfAborted();
    return json(await save(owner, parseSportsReport(value)), 201);
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof SportsReportError) return json({ error: error.message }, error.status);
    if (error instanceof DOMException && error.name === "QuotaExceededError") return json({ error: "Device storage is full. Nothing was saved." }, 507);
    return json({ error: "The browser trail archive is unavailable." }, 503);
  }
}

/** Adapter for explicit transfer to/from the paired host. Uses the visible local report archive. */
export function browserTrailPort(owner: string) {
  return {
    list: (after: Cursor) => run(["reports"], "readonly", tx => new Promise<{ ids: string[]; after: Cursor }>((resolve, reject) => {
      const cursor = tx.objectStore("reports").openKeyCursor(IDBKeyRange.bound([owner, after ?? ""], [owner, "\uffff"], true, true));
      const ids: string[] = [];
      cursor.onerror = () => reject(cursor.error);
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current) return resolve({ ids, after: null });
        if (ids.length >= receiptPageSize) return resolve({ ids, after: ids.at(-1) ?? null });
        ids.push((current.primaryKey as [string, string])[1]);
        current.continue();
      };
    })),
    read: async (id: string): Promise<TrailReplica | null> => {
      const record = await run(["reports", "photos"], "readonly", async tx => {
        const [report, photo] = await Promise.all([
          get(tx.objectStore("reports").get([owner,id])), get(tx.objectStore("photos").get([owner,id])),
        ]);
        return { report: report as Stored | undefined, photo: photo as Photo | undefined };
      });
      if (!record.report) return null;
      const mime = record.photo?.blob.type;
      return { report: record.report.payload, recordedAt: record.report.saved,
        ...(record.photo && (mime === "image/jpeg" || mime === "image/png")
          ? { photo: encodeTrailPhoto(new Uint8Array(await record.photo.blob.arrayBuffer()), mime) } : {}) };
    },
    accept: async (incoming: TrailReplica) => {
      const prior = await browserTrailPort(owner).read(incoming.report.id);
      const decision = compareTrailReplica(prior, incoming);
      if (decision === "conflict" || decision === "exists") return decision;
      const id = incoming.report.id;
      const priorChecksum = prior?.photo ? await checksumBytes(trailPhotoBytes(prior.photo)) : undefined;
      const checksum = incoming.photo ? await checksumBytes(trailPhotoBytes(incoming.photo)) : undefined;
      return run(["reports", "photos"], "readwrite", async tx => {
        const reports = tx.objectStore("reports"), photos = tx.objectStore("photos");
        const [current, currentPhoto]: [Stored | undefined, Photo | undefined] = await Promise.all([
          get(reports.get([owner,id])), get(photos.get([owner,id])),
        ]);
        if (Boolean(current) !== Boolean(prior) || currentPhoto?.checksum !== priorChecksum) return "conflict" as const;
        if (decision === "inserted") await get(reports.add({ owner, id, payload: incoming.report,
          time: incoming.report.occurredAt, saved: incoming.recordedAt } satisfies Stored));
        if (incoming.photo && checksum) await get(photos.add({ owner, id, checksum,
          blob: new Blob([trailPhotoBytes(incoming.photo)], { type: incoming.photo.mime }) } satisfies Photo));
        return decision;
      });
    },
  };
}
