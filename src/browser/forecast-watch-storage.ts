/** Profile-scoped IndexedDB watch records and notices. */
import { ForecastChangeWatchError, type ForecastWatchReading, type WatchInput } from "../answer-tools/forecast-watch-domain.js";

export interface BrowserWatch extends WatchInput {
  owner: string;
  id: string;
  location: string;
  timezone: string;
  enabled: 0 | 1;
  createdAt: string;
  stoppedAt: string | null;
  checkedAt: string | null;
  cursorAt: string;
  baseline: ForecastWatchReading | null;
}
export interface BrowserWatchNotice {
  id: string;
  owner: string;
  watchId: string;
  targetAt: string;
  timezone: string;
  latitude: number;
  longitude: number;
  detectedAt: string;
  previous: ForecastWatchReading;
  current: ForecastWatchReading;
}
type Store = "watches" | "notices";
let database: Promise<IDBDatabase> | undefined;

function connect() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open("regardless-forecast-watches", 1);
    let blocked = false;
    opening.onblocked = () => {
      blocked = true;
      reject(new Error("Close other app tabs to open the watch archive."));
    };
    opening.onupgradeneeded = () => {
      const db = opening.result;
      const watches = db.createObjectStore("watches", { keyPath: ["owner", "id"] });
      watches.createIndex("ownerCreated", ["owner", "createdAt"]);
      watches.createIndex("activeOwner", ["owner", "enabled", "targetAt"]);
      watches.createIndex("activeLocation", ["location", "enabled", "targetAt"]);
      db.createObjectStore("notices", { keyPath: ["owner", "watchId", "current.id"] }).createIndex("ownerDetected", ["owner", "detectedAt"]);
    };
    opening.onsuccess = () => {
      const db = opening.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
    opening.onerror = () => reject(opening.error);
  }).catch(error => { database = undefined; throw error; });
}

export function watchRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function watchTransaction<T>(stores: Store[], mode: IDBTransactionMode, act: (tx: IDBTransaction) => Promise<T>) {
  const tx = (await connect()).transaction(stores, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Forecast watch transaction was aborted."));
  });
  void done.catch(() => {});
  try {
    const value = await act(tx);
    await done;
    return value;
  } catch (error) {
    try { tx.abort(); } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "InvalidStateError")) throw cause;
    }
    await done.catch(() => {});
    throw error;
  }
}

export function activeRange(prefix: string, now: string) {
  return IDBKeyRange.bound([prefix, 1, now], [prefix, 1, "\uffff"], true);
}

export function recentByOwner<T>(store: Store, index: string, owner: string, limit: number) {
  return watchTransaction([store], "readonly", tx => new Promise<T[]>((resolve, reject) => {
    const cursor = tx.objectStore(store).index(index).openCursor(IDBKeyRange.bound([owner, ""], [owner, "\uffff"]), "prev");
    const rows: T[] = [];
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) { resolve(rows); return; }
      rows.push(item.value);
      if (rows.length >= limit) resolve(rows);
      else item.continue();
    };
  }));
}

export async function requireWatch(tx: IDBTransaction, owner: string, id: string) {
  const row: BrowserWatch | undefined = await watchRequest(tx.objectStore("watches").get([owner, id]));
  if (!row) throw new ForecastChangeWatchError("Forecast watch not found.", 404);
  return row;
}
