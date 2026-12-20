/** Private immutable browser indexes for owner-explicit saves; raw weather receipts live in the provider archive. */
type Entry<T> = { id: string; group: string; identity: string; sort: string; item: T };
let opened: Promise<IDBDatabase> | undefined;
function database() {
  return opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("regardless-saved-views", 1);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error("Close other tabs to update the saved views archive."));
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore("entries", { keyPath: "id" });
      store.createIndex("identity", ["group", "identity"], { unique: true });
      store.createIndex("timeline", ["group", "sort", "id"]);
    };
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => { db.close(); opened = undefined; };
      resolve(db);
    };
  }).catch(error => { opened = undefined; throw error; });
}
function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function lookupSaved<T>(id: string) {
  const db = await database();
  const row: Entry<T> | undefined = await result(db.transaction("entries", "readonly").objectStore("entries").get(id));
  return row;
}
export async function saveView<T>(group: string, identity: string, sort: string, item: T): Promise<Entry<T>> {
  const db = await database();
  const tx = db.transaction("entries", "readwrite"), entries = tx.objectStore("entries");
  const find = entries.index("identity").get([group, identity]);
  let chosen: Entry<T>;
  find.onsuccess = () => {
    const existing: Entry<T> | undefined = find.result;
    chosen = existing ?? { id: crypto.randomUUID(), group, identity, sort, item };
    if (!existing) entries.add(chosen);
  };
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(chosen);
    tx.onabort = () => reject(tx.error ?? new Error("Could not save the archive record."));
  });
}
export async function recentViews<T>(group: string, start: string, end: string, limit: number) {
  const db = await database();
  const rows: Entry<T>[] = [];
  await new Promise<void>((resolve, reject) => {
    const index = db.transaction("entries", "readonly").objectStore("entries").index("timeline");
    const open = index.openCursor(IDBKeyRange.bound([group, start], [group, end, "\uffff"]), "prev");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const cursor = open.result;
      if (!cursor) return resolve();
      rows.push(cursor.value);
      if (rows.length === limit + 1) resolve();
      else cursor.continue();
    };
  });
  return { rows: rows.slice(0, limit), truncated: rows.length > limit };
}
