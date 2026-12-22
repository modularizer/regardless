const database = "regardless-home-forecast";
const storeName = "forecasts";
const maxEntries = 8;
const maxAge = 24 * 60 * 60_000;
const maxBytes = 512_000;
let connection;

/** Exact display inputs. No request headers, profile, name, or provider credentials. */
export function homeForecastKey({ latitude, longitude, timezone }, source, elevation) {
  return JSON.stringify([latitude, longitude, timezone, source ?? "auto", elevation ?? null]);
}

function openCache() {
  if (!connection)
    connection = new Promise((resolve, reject) => {
      const opening = indexedDB.open(database, 1);
      let abandoned = false;
      opening.onupgradeneeded = () => opening.result.createObjectStore(storeName, { keyPath: "key" }).createIndex("saved", "saved");
      opening.onblocked = () => {
        abandoned = true;
        reject(new Error("Forecast cache unavailable"));
      };
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result;
        if (abandoned) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          connection = null;
        };
        resolve(db);
      };
    }).catch((error) => {
      connection = null;
      throw error;
    });
  return connection;
}

function usableForecast(data, today) {
  return (
    Array.isArray(data?.days) &&
    data.days.length > 0 &&
    data.days.length <= 31 &&
    data.days.some(
      (day) => day?.date === today && (Number.isFinite(day.high) || Number.isFinite(day.low) || typeof day.condition === "string"),
    )
  );
}

export async function readHomeForecastCache(key, today, now = Date.now()) {
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const reading = db.transaction(storeName).objectStore(storeName).get(key);
    reading.onsuccess = () => {
      const row = reading.result;
      resolve(row?.today === today && row.saved <= now && now - row.saved <= maxAge && usableForecast(row.data, today) ? row.data : null);
    };
    reading.onerror = () => reject(reading.error);
  });
}

export async function saveHomeForecastCache(key, today, data, saved = Date.now()) {
  if (data?.stale || !usableForecast(data, today) || new TextEncoder().encode(JSON.stringify(data)).length > maxBytes) return;
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    const prior = store.get(key);
    prior.onsuccess = () => {
      if (prior.result?.saved > saved) return;
      store.put({ key, today, saved, data });
      let kept = 0;
      const entries = store.index("saved").openCursor(null, "prev");
      entries.onsuccess = () => {
        const entry = entries.result;
        if (!entry) return;
        if (++kept > maxEntries) entry.delete();
        entry.continue();
      };
    };
  });
}

/** Race the IndexedDB paint and network. Either may fail; only the fresh result wins permanently. */
export async function raceHomeForecast({ read, refresh, apply, using, save = () => {}, today }) {
  let fresh = false;
  let savedAt = null;
  const applySaved = (data) => {
    if (fresh || !using() || !usableForecast(data, today)) return;
    const when = Date.parse(data.retrievedAt ?? "");
    if (savedAt !== null && (!Number.isFinite(when) || when <= savedAt)) return;
    savedAt = Number.isFinite(when) ? when : -Infinity;
    apply({ ...data, stale: true });
  };
  // Invoke both immediately (even if storage is blocked by another tab).
  try {
    void Promise.resolve(read())
      .then(applySaved)
      .catch(() => {});
  } catch {
    /* IndexedDB is optional. */
  }
  const response = await refresh();
  if (!using()) return null;
  if (!response?.stale && usableForecast(response, today)) {
    fresh = true;
    apply(response);
    void Promise.resolve()
      .then(() => save(response))
      .catch(() => {});
  } else if (response?.stale && usableForecast(response, today)) {
    applySaved(response);
  } else {
    throw new Error("No forecast available. Try again.");
  }
  return response;
}
