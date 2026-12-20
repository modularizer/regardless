/** Immutable verified outcomes and revision-checked policy, scoped to a browser household profile. */
import { locationKey } from "../archive/location-key.js";
import {
  defaultForecastTrustPolicy, draftTrustPolicy, ForecastTrustPolicyError, trustSources, type ForecastTrustPolicy,
} from "../answer-tools/forecast-trust-domain.js";
import { validateVerifiedDailyHighs, VerifiedHighInputError, type VerifiedDailyHigh } from "../answer-tools/verified-daily-high.js";
import { parseWeeklyLocation, type Location } from "../weather/location-query.js";
import { dateInZone, record, shiftDay } from "../weather/model.js";
import { localPersonal } from "./personal-store.js";

export const browserTrustSources = trustSources.filter(source => source.id !== "weather-gov");
export async function requireForecastProfile(owner: string) {
  const { profiles } = await localPersonal.profiles();
  if (!profiles.some(profile => profile.id === owner)) throw new ForecastTrustPolicyError("That household profile is not available.", 404);
}

type Table = "policies" | "observations";
type Outcome = VerifiedDailyHigh & { owner: string; key: string; timezone: string; recordedAt: string };
let connection: Promise<IDBDatabase> | undefined;
function open() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("regardless-forecast-verification", 1);
    let blocked = false;
    req.onblocked = () => { blocked = true; reject(new Error("Close other app tabs to open verification data.")); };
    req.onupgradeneeded = () => {
      req.result.createObjectStore("policies");
      req.result.createObjectStore("observations", { keyPath: ["owner", "key", "timezone", "date"] });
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
function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function transact<T>(table: Table, mode: IDBTransactionMode, act: (store: IDBObjectStore) => Promise<T>) {
  const tx = (await open()).transaction(table, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Verification transaction was aborted."));
  });
  void done.catch(() => {});
  try {
    const value = await act(tx.objectStore(table));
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

export const readBrowserTrustPolicy = (owner: string) => transact("policies", "readonly", async store =>
  (await result<ForecastTrustPolicy | undefined>(store.get(owner))) ?? defaultForecastTrustPolicy(),
);

export function draftBrowserTrustPolicy(input: unknown) {
  const draft = draftTrustPolicy(input);
  if (draft.rules.some(rule => !browserTrustSources.some(source => source.id === rule.source)))
    throw new ForecastTrustPolicyError("Choose a forecast model available in the browser.");
  return draft;
}

export function saveBrowserTrustPolicy(owner: string, input: unknown) {
  const draft = draftBrowserTrustPolicy(input);
  return transact("policies", "readwrite", async store => {
    const before = (await result<ForecastTrustPolicy | undefined>(store.get(owner))) ?? defaultForecastTrustPolicy();
    if (before.revision !== draft.revision) throw new ForecastTrustPolicyError("Trust rules changed. Review the latest rules and try again.", 409);
    const policy: ForecastTrustPolicy = { revision: before.revision + 1, rules: draft.rules,
      autoLearn: draft.autoLearn ?? before.autoLearn, updatedAt: new Date().toISOString() };
    await result(store.put(policy, owner));
    return policy;
  });
}

export function evidenceBatch(input: unknown, now: Date) {
  const data = record(input), selected = record(data.location);
  if (typeof selected.latitude !== "number" || typeof selected.longitude !== "number")
    throw new VerifiedHighInputError("Provide exact numeric coordinates for the measured location.");
  const location = parseWeeklyLocation(selected, now);
  return { location, days: validateVerifiedDailyHighs(data.days, location, now) };
}
export function saveBrowserVerifiedHighs(owner: string, input: unknown) {
  const now = new Date(), { location, days } = evidenceBatch(input, now);
  const key = locationKey(location), { timezone } = location;
  return transact("observations", "readwrite", async store => {
    let inserted = 0;
    for (const item of days) {
      const prior: Outcome | undefined = await result(store.get([owner, key, timezone, item.date]));
      if (prior) {
        if (prior.measuredHighC !== item.measuredHighC || prior.observationSource !== item.observationSource ||
            prior.evidenceRef !== item.evidenceRef || prior.verifiedAt !== item.verifiedAt)
          throw new ForecastTrustPolicyError("A different verified high already exists for " + item.date + "; nothing was imported.", 409);
        continue;
      }
      await result(store.add({ ...item, owner, key, timezone, recordedAt: now.toISOString() } satisfies Outcome));
      inserted++;
    }
    return { inserted, alreadyRecorded: days.length - inserted };
  });
}

export function browserOutcomes(owner: string, location: Location, now: Date, limit: number) {
  const { timezone } = location, key = [owner, locationKey(location), timezone], today = dateInZone(now, timezone);
  const range = IDBKeyRange.bound([...key, shiftDay(today, -366)], [...key, today], false, true);
  return transact("observations", "readonly", store => new Promise<Outcome[]>((resolve, reject) => {
    const req = store.openCursor(range, "prev");
    const rows: Outcome[] = [];
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) { resolve(rows); return; }
      const row: Outcome = cursor.value;
      if (row.windowEnd <= +now && Date.parse(row.verifiedAt) <= +now && Date.parse(row.recordedAt) <= +now) rows.push(row);
      if (rows.length >= limit) resolve(rows);
      else cursor.continue();
    };
  }));
}
