/** Native IndexedDB implementation of Regardless's provider archive storage port. */
import { dateInZone, shiftDay } from "../weather/model.js";
import {
  providerDateRange, type ProviderArchiveRow, type ProviderArchiveStore, type ProviderPayload, type ReceiptMetadata, type ProviderDateRange, type ProviderRangeReceipt,
} from "../weather/provider-archive-port.js";

import { onlyWeatherProvider, receiptPageSize, type Cursor } from "../sync/archive-sync.js";

export const downloadedArchivePreference = "regardless-weather-sync-origin:v1";
export const downloadedArchiveName = (origin: string) => "regardless-weather-sync:" + origin;
const databaseName = "regardless-browser-weather";
const receipts = "receipts", payloads = "payloads", requestIndex = "requestTime", providerIndex = "providerUrl";

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The local weather archive transaction was canceled"));
    tx.onerror = () => reject(tx.error ?? new Error("The local weather archive could not be written"));
  });
}

function openDatabase(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(name, 2);
    let abandoned = false;
    open.onblocked = () => {
      abandoned = true;
      reject(new Error("Close other Regardless tabs, then retry the local archive update."));
    };
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(payloads)) db.createObjectStore(payloads, { keyPath: "checksum" });
      const store = db.objectStoreNames.contains(receipts) ? open.transaction!.objectStore(receipts) :
        db.createObjectStore(receipts, { keyPath: "id" });
      if (!store.indexNames.contains(requestIndex)) store.createIndex(requestIndex, ["key", "retrievedAt", "id"]);
      if (!store.indexNames.contains(providerIndex)) store.createIndex(providerIndex, "providerUrl");
    };
    open.onsuccess = () => {
      const db = open.result;
      if (abandoned) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
    open.onerror = () => reject(open.error);
  });
}

function scan(
  tx: IDBTransaction,
  bounds: IDBKeyRange,
  accept: (receipt: ReceiptMetadata) => boolean,
  limit = Infinity,
  maxScanned = Infinity,
) {
  return new Promise<ReceiptMetadata[]>((resolve, reject) => {
    const rows: ReceiptMetadata[] = [];
    const index = tx.objectStore(receipts).index(requestIndex);
    let scanned = 0;
    const cursor = index.openCursor(bounds, "prev");
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current || scanned++ >= maxScanned) { resolve(rows); return; }
      const row = current.value as ReceiptMetadata;
      if (accept(row)) {
        rows.push(row);
        if (rows.length >= limit) { resolve(rows); return; }
      }
      current.continue();
    };
  });
}

export class IndexedDbProviderStore implements ProviderArchiveStore {
  private connection?: Promise<IDBDatabase>;
  constructor(private readonly name = databaseName) {}

  private db() {
    return this.connection ??= openDatabase(this.name).catch(error => {
      delete this.connection;
      throw error;
    });
  }

  async close() {
    if (this.connection) (await this.connection).close();
    delete this.connection;
  }

  private async materialize(db: IDBDatabase, rows: ReceiptMetadata[]) {
    if (!rows.length) return [];
    // Receipts and their payloads are immutable after they commit.
    const store = db.transaction(payloads, "readonly").objectStore(payloads);
    return Promise.all(rows.map(async receipt => {
      const payload: ProviderPayload | undefined = await request(store.get(receipt.checksum));
      if (!payload) throw new Error("A saved weather receipt has no payload");
      return { receipt, payload };
    }));
  }

  async latest(key: string, minimumExpiry?: number) {
    const db = await this.db();
    const rows = await scan(db.transaction(receipts, "readonly"), IDBKeyRange.bound([key, ""], [key, "\uffff"]),
      row => minimumExpiry === undefined || row.expires > minimumExpiry, 1);
    return (await this.materialize(db, rows))[0] ?? null;
  }

  /** Newest distinct payload versions in a bounded, exact request time window. */
  async revisions(key: string, start: string, asOf: string, limit: number) {
    const db = await this.db();
    let previous = "";
    const bounds = IDBKeyRange.bound([key, start], [key, asOf, "\uffff"]);
    const rows = await scan(db.transaction(receipts, "readonly"), bounds, row => {
      if (row.status !== 200 || row.checksum === previous) return false;
      previous = row.checksum;
      return true;
    }, limit, 128);
    return this.materialize(db, rows);
  }

  async byDate(key: string, zone: string, first: string, last: string) {
    if (first > last) return [];
    const db = await this.db();
    const seen = new Set<string>();
    const bounds = IDBKeyRange.bound([key, shiftDay(first, -2)], [key, shiftDay(last, 2)]);
    const rows = await scan(db.transaction(receipts, "readonly"), bounds, row => {
      if (row.status !== 200) return false;
      const date = dateInZone(row.retrievedAt, zone);
      if (date < first || date > last || seen.has(date)) return false;
      seen.add(date);
      return true;
    });
    return this.materialize(db, rows);
  }

  async dateRanges(range: ProviderDateRange, stableThrough: string): Promise<ProviderRangeReceipt[]> {
    const db = await this.db(), prefix = range.shape.split("?")[0] + "?";
    return new Promise((resolve, reject) => {
      const index = db.transaction(receipts, "readonly").objectStore(receipts).index(providerIndex);
      const cursor = index.openCursor(IDBKeyRange.bound(prefix, prefix + "\uffff"));
      const latest = new Map<string, ProviderRangeReceipt>();
      cursor.onerror = () => reject(cursor.error);
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) { resolve([...latest.values()]); return; }
        const row = item.value as ReceiptMetadata;
        const candidate = row.status === 200 ? providerDateRange(new URL(row.providerUrl)) : null;
        const previous = latest.get(row.key);
        if (candidate?.shape === range.shape && candidate.from <= range.until && candidate.until >= range.from &&
          (row.expires > Date.now() || candidate.from <= stableThrough) && (!previous || row.retrievedAt > previous.retrievedAt))
          latest.set(row.key, row);
        item.continue();
      };
    });
  }

  async list(after: Cursor) {
    const db = await this.db();
    const receiptStore = db.transaction(receipts, "readonly").objectStore(receipts);
    const ids = await new Promise<string[]>((resolve, reject) => {
      const next = receiptStore.openCursor(after === null ? undefined : IDBKeyRange.lowerBound(after, true));
      const matching: string[] = [];
      next.onerror = () => reject(next.error);
      next.onsuccess = () => {
        const cursor = next.result;
        if (!cursor) return resolve(matching);
        const id = cursor.primaryKey as string;
        const row = cursor.value as ReceiptMetadata;
        if (onlyWeatherProvider(new URL(row.providerUrl))) matching.push(id);
        if (matching.length > receiptPageSize) resolve(matching);
        else cursor.continue();
      };
    });
    const page = ids.slice(0, receiptPageSize);
    return { ids: page, after: ids.length > receiptPageSize ? page[page.length - 1] ?? null : null };
  }

  async read(id: string) {
    const db = await this.db();
    const receipt: ReceiptMetadata | undefined = await request(db.transaction(receipts, "readonly").objectStore(receipts).get(id));
    return receipt ? (await this.materialize(db, [receipt]))[0] ?? null : null;
  }

  accept(row: ProviderArchiveRow) { return this.write(row, true); }

  async append(row: ProviderArchiveRow) { await this.write(row, false); }

  private async write({ receipt, payload }: ProviderArchiveRow, repeat: boolean): Promise<"inserted" | "exists"> {
    const db = await this.db();
    const tx = db.transaction([receipts, payloads], "readwrite");
    const settled = committed(tx);
    const records = tx.objectStore(receipts);
    let result: "inserted" | "exists" = "inserted";
    let conflict = false;
    const find = records.get(receipt.id);
    find.onsuccess = () => {
      const saved: ReceiptMetadata | undefined = find.result;
      if (saved) {
        result = "exists";
        conflict = !repeat || Object.entries(saved).some(([name, value]) => value !== receipt[name as keyof ReceiptMetadata]);
        return;
      }
      const bodies = tx.objectStore(payloads);
      const exists = bodies.getKey(payload.checksum);
      exists.onsuccess = () => {
        if (exists.result === undefined) bodies.add(payload);
        records.add(receipt);
      };
    };
    await settled;
    if (conflict) throw new Error("Different weather receipts cannot share an ID.");
    return result;
  }
}
