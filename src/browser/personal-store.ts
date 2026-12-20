/** IndexedDB adapter for the existing personal record model. No data is sent over the network. */
import { copyWardrobe, decideWardrobe, wardrobeDigest, wardrobePhotoBytes, type WardrobeApply, type WardrobeCopy } from "../sync/wardrobe.js";
import { samePersonalLog } from "../sync/personal-log.js";
import { receiptPageSize, type Cursor } from "../sync/archive-sync.js";
import { locationKey } from "../archive/location-key.js";
import { parseHouseholdObservations } from "../answer-tools/household-save-domain.js";
import { HouseholdError, isProfileId, parseHouseholdProfile, primaryProfileId, type HouseholdProfile } from "../storage/household-domain.js";
import { dateInZone, shiftDay } from "../weather/model.js";
import {
  CustomMetricError, maxDefinitions, parseCustomMetricDefinition, snapshotCustomMetrics, type CustomMetricDefinition,
} from "../personal-weather/custom-metrics-domain.js";
import {
  checkWeatherCaptureTime, checkWeatherRetry, parseEntry, parseWeatherDay, WeatherLogError, weatherEntryResult, type EntryRow,
} from "../personal-weather/log-domain.js";
import { parseWardrobeItem, snapshotWardrobe, wardrobeItemId, WardrobeError, type WardrobeItem } from "../personal-weather/wardrobe-domain.js";

import { calendarListLimit, parseCalendarEvent, parseCalendarEventDeletion, upcomingCalendarEvents, type CalendarEvent } from "../personal-weather/calendar-domain.js";

type Stores = "profiles" | "wardrobe" | "metrics" | "entries" | "calendar";
type ClothingRow = { owner: string; id: string; item: WardrobeItem; archived: boolean; revision?: string; photo?: Blob };
type MetricRow = { owner: string; id: string; definition: CustomMetricDefinition };
type StoredEntry = EntryRow & { owner: string; location: string; instant: string; recorded: string; outfitAt?: string };
const defaultProfile: HouseholdProfile = { id: primaryProfileId, name: "Me", relationship: "self" };
const dbName = "regardless-personal-archive";
const bounded = ["profiles", "wardrobe", "metrics", "entries"] as const;
let connection: Promise<IDBDatabase> | undefined;

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function open(): Promise<IDBDatabase> {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(dbName, 2);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("Close other Regardless tabs to open the personal archive.")); };
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      if (oldVersion < 2) {
        const calendar = db.createObjectStore("calendar", { keyPath: ["owner", "id"] });
        calendar.createIndex("upcoming", ["owner", "oneOffStartsAt", "id"]);
        calendar.createIndex("repeats", ["owner", "repeats", "id"]);
      }
      if (oldVersion >= 1) return;
      db.createObjectStore("profiles", { keyPath: "id" }).add(defaultProfile);
      for (const name of ["wardrobe", "metrics"] as const) {
        db.createObjectStore(name, { keyPath: ["owner", "id"] }).createIndex("owner", "owner");
      }
      const entries = db.createObjectStore("entries", { keyPath: "id" });
      entries.createIndex("timeline", ["owner", "location", "instant", "recorded", "id"]);
      entries.createIndex("outfit", ["owner", "location", "outfitAt", "id"]);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => { db.close(); connection = undefined; };
      resolve(db);
    };
  }).catch((error) => { connection = undefined; throw error; });
}

async function transact<T>(names: readonly Stores[], mode: IDBTransactionMode, action: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const tx = (await open()).transaction(names, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The personal archive transaction was aborted."));
  });
  // Attach an early rejection handler before awaiting any individual request.
  void done.catch(() => {});
  try {
    const value = await action(tx);
    await done;
    return value;
  } catch (error) {
    try { tx.abort(); } catch (abortError) {
      if (!(abortError instanceof DOMException) || abortError.name !== "InvalidStateError") throw abortError;
    }
    await done.catch(() => {});
    throw error;
  }
}

async function assertOwner(tx: IDBTransaction, id: unknown): Promise<string> {
  if (!isProfileId(id)) throw new HouseholdError("Choose a valid household profile.");
  if (id !== primaryProfileId && !await result(tx.objectStore("profiles").getKey(id)))
    throw new HouseholdError("That household profile is not available.", 404);
  return id;
}
function inOwner<T>(name: "wardrobe" | "metrics", owner: unknown, mode: IDBTransactionMode, action: (tx: IDBTransaction, id: string) => Promise<T>) {
  return transact(["profiles", name], mode, async tx => action(tx, await assertOwner(tx, owner)));
}
const ownerRows = <T>(tx: IDBTransaction, name: "wardrobe" | "metrics", owner: string): Promise<T[]> =>
  result(tx.objectStore(name).index("owner").getAll(owner));
const textOrder = (a: string, b: string) => a.toLowerCase().localeCompare(b.toLowerCase());
const lower = (s: string) => s.toLowerCase();
const listClothes = (tx: IDBTransaction, id: string) => ownerRows<ClothingRow>(tx, "wardrobe", id);
const listMetrics = (tx: IDBTransaction, id: string) => ownerRows<MetricRow>(tx, "metrics", id);

function readClothing(owner: string, id: string) {
  return inOwner("wardrobe", owner, "readonly", (tx, selected) =>
    result<ClothingRow | undefined>(tx.objectStore("wardrobe").get([selected, id])));
}
async function serializeClothing(row: ClothingRow) {
  return copyWardrobe(row.item, row.photo ? { mime: row.photo.type, bytes: new Uint8Array(await row.photo.arrayBuffer()) } : undefined);
}

async function insertWeather(tx: IDBTransaction, owner: string, input: unknown) {
  const entry = parseEntry(input);
  const records = tx.objectStore("entries");
  const prior: StoredEntry | undefined = await result(records.get(entry.id));
  if (prior) {
    if (prior.owner !== owner) throw new WeatherLogError("Couldn’t save that entry ID.", 409);
    checkWeatherRetry(prior, entry);
    return weatherEntryResult(prior);
  }
  const now = new Date();
  checkWeatherCaptureTime(entry, now);
  const [clothes, metrics] = await Promise.all([
    Promise.all(entry.wardrobe.map(ref => result<ClothingRow | undefined>(tx.objectStore("wardrobe").get([owner, ref.id])))),
    Promise.all(entry.customMetrics.map(ref => result<MetricRow | undefined>(tx.objectStore("metrics").get([owner, ref.id])))),
  ]);
  const wardrobe = snapshotWardrobe(clothes.flatMap(row => row && !row.archived ? [row.item] : []), entry.wardrobe);
  const customMetrics = snapshotCustomMetrics(metrics.flatMap(row => row ? [row.definition] : []), entry.customMetrics);
  const saved: StoredEntry = {
    id: entry.id, owner, location: locationKey(entry), kind: entry.kind, instant: entry.validAt, recorded: now.toISOString(),
    latitude: entry.latitude, longitude: entry.longitude, timezone: entry.timezone, valid_at: new Date(entry.validAt), recorded_at: now,
    notes: entry.notes, measurements: entry.measurements, clothing: entry.clothing, comfort: entry.comfort, activity: entry.activity,
    layers_kept_on: entry.layersKeptOn, layers_taken_off: entry.layersTakenOff, layers_added: entry.layersAdded, wardrobe,
    hair_length: entry.hairLength, facial_hair: entry.facialHair, marine: entry.marine, lake_ice: entry.lakeIce, custom_metrics: customMetrics,
    ...(entry.kind === "observation" && entry.measurements.temperatureC !== undefined && (
       entry.clothing || entry.comfort || entry.layersKeptOn || entry.layersTakenOff || entry.layersAdded || wardrobe.length
    ) ? { outfitAt: entry.validAt } : {}),
  };
  await result(records.add(saved));
  return weatherEntryResult(saved);
}

type StoredCalendarEvent = CalendarEvent & { owner: string; oneOffStartsAt?: string; repeats?: number };
export const localPersonal = {
  calendarEvents(owner: string, now = new Date()) {
    return transact(["profiles", "calendar"], "readonly", async tx => {
      const id = await assertOwner(tx, owner);
      const range = IDBKeyRange.bound([id, now.toISOString()], [id, []]);
      const store = tx.objectStore("calendar");
      const repeatsRange = IDBKeyRange.bound([id, 1], [id, 1, []]);
      const [oneOffs, repeats]: StoredCalendarEvent[][] = await Promise.all([
        result(store.index("upcoming").getAll(range, calendarListLimit)),
        result(store.index("repeats").getAll(repeatsRange)),
      ]);
      return { events: upcomingCalendarEvents([...(oneOffs ?? []), ...(repeats ?? [])].map(
        ({ owner: _owner, oneOffStartsAt: _oneOffStartsAt, repeats: _repeats, ...event }) => event,
      ), now) };
    });
  },
  saveCalendarEvent(owner: string, input: unknown) {
    return transact(["profiles", "calendar"], "readwrite", async tx => {
      const id = await assertOwner(tx, owner);
      const event = parseCalendarEvent(input, crypto.randomUUID());
      await result(tx.objectStore("calendar").add({ ...event, owner: id, ...(event.repeat ? { repeats: 1 } : { oneOffStartsAt: event.startsAt }) }));
      return { event };
    });
  },
  deleteCalendarEvent(owner: string, input: unknown) {
    return transact(["profiles", "calendar"], "readwrite", async tx => {
      const id = await assertOwner(tx, owner);
      const eventId = parseCalendarEventDeletion(input);
      const store = tx.objectStore("calendar");
      if (!await result(store.getKey([id, eventId]))) return { deleted: false };
      await result(store.delete([id, eventId]));
      return { deleted: true };
    });
  },
  profiles() {
    return transact(["profiles"], "readonly", async tx => {
      const profiles = await result<HouseholdProfile[]>(tx.objectStore("profiles").getAll());
      return { profiles: profiles.sort((a, b) => Number(b.id === primaryProfileId) - Number(a.id === primaryProfileId) || textOrder(a.name, b.name) || a.id.localeCompare(b.id)) };
    });
  },
  saveProfile(input: unknown) {
    const { id, label, rel } = parseHouseholdProfile(input);
    return transact(["profiles"], "readwrite", async tx => {
      const profiles = tx.objectStore("profiles");
      const rows = await result<HouseholdProfile[]>(profiles.getAll());
      if (id !== undefined && !rows.some(item => item.id === id)) throw new HouseholdError("That household profile is not available.", 404);
      if (id === undefined && rows.length >= 32) throw new HouseholdError("This household already has 32 profiles.", 409);
      if (rows.some(item => item.id !== id && lower(item.name) === lower(label))) throw new HouseholdError("That name is already used in this household.", 409);
      const saved: HouseholdProfile = { id: id ?? crypto.randomUUID(), name: label, relationship: rel };
      await result(profiles.put(saved));
      return saved;
    });
  },
  wardrobe(owner: string) {
    return inOwner("wardrobe", owner, "readonly", async (tx, id) => (await listClothes(tx, id))
      .filter(row => !row.archived).map(({item,photo}) => ({ ...item, hasPhoto: Boolean(photo) }))
      .sort((a, b) => a.garment.localeCompare(b.garment) || textOrder(a.label, b.label) || a.id.localeCompare(b.id)).slice(0, 200));
  },
  saveWardrobe(owner: string, input: unknown) {
    const item = parseWardrobeItem(input);
    return inOwner("wardrobe", owner, "readwrite", async (tx, id) => {
      const active = (await listClothes(tx, id)).filter(row => !row.archived);
      if (!active.some(row => row.id === item.id) && active.length >= 200) throw new WardrobeError("Your wardrobe has 200 items. Archive an item first.", 409);
      if (active.some(row => row.id !== item.id && row.item.garment === item.garment && lower(row.item.label) === lower(item.label)))
        throw new WardrobeError("That garment name is already in your wardrobe.", 409);
      const photo = active.find(row => row.id === item.id)?.photo;
      await result(tx.objectStore("wardrobe").put({ owner:id, id:item.id, item, archived:false, revision:crypto.randomUUID(), ...(photo ? {photo} : {}) } satisfies ClothingRow));
      return { ...item, hasPhoto: Boolean(photo) };
    });
  },
  removeWardrobe(owner: string, input: unknown) {
    const item = wardrobeItemId(input);
    return inOwner("wardrobe", owner, "readwrite", async (tx, id) => {
      const store = tx.objectStore("wardrobe");
      const row: ClothingRow | undefined = await result(store.get([id, item]));
      if (!row || row.archived) return { removed:false };
      await result(store.put({ owner:id, id:item, item:row.item, archived:true, revision:crypto.randomUUID() } satisfies ClothingRow));
      return { removed:true };
    });
  },
  wardrobePhoto(owner: string, value: unknown) {
    const id = wardrobeItemId({ id: value });
    return inOwner("wardrobe", owner, "readonly", async (tx, profile) => {
      const row: ClothingRow | undefined = await result(tx.objectStore("wardrobe").get([profile,id]));
      return row && !row.archived ? row.photo : undefined;
    });
  },
  saveWardrobePhoto(owner: string, value: unknown, photo: Blob | null) {
    const id = wardrobeItemId({ id: value });
    return inOwner("wardrobe", owner, "readwrite", async (tx, profile) => {
      const store = tx.objectStore("wardrobe");
      const row: ClothingRow | undefined = await result(store.get([profile,id]));
      if (!row || row.archived) {
        if (!photo) return { hasPhoto:false };
        throw new WardrobeError("Save the wardrobe item before adding its photo.",404);
      }
      await result(store.put({ owner:profile, id, item:row.item, archived:false, revision:crypto.randomUUID(), ...(photo ? {photo} : {}) } satisfies ClothingRow));
      return { hasPhoto:Boolean(photo) };
    });
  },
  listWardrobeSync(owner: string, after: Cursor) {
    return inOwner("wardrobe", owner, "readonly", async (tx, selected) => {
      const ids = (await listClothes(tx, selected)).flatMap(row =>
        !row.archived && (!after || row.id > after) ? [row.id] : []).sort();
      const page = ids.slice(0, receiptPageSize);
      return { ids: page, after: ids.length > receiptPageSize ? page.at(-1) ?? null : null };
    });
  },
  async wardrobeSyncCopy(owner: string, id: string): Promise<WardrobeCopy | null> {
    const row = await readClothing(owner, id);
    return row && !row.archived ? serializeClothing(row) : null;
  },
  async acceptWardrobeSync(owner: string, incoming: WardrobeCopy, base: string | null): Promise<WardrobeApply> {
    const id = incoming.item.id;
    const before = await readClothing(owner, id);
    const previous = before && !before.archived ? await serializeClothing(before) : null;
    const decision = decideWardrobe(base, await wardrobeDigest(incoming), previous && await wardrobeDigest(previous),
      Boolean(before?.archived), Boolean(incoming.photo), Boolean(previous?.photo));
    if (decision !== "inserted" && decision !== "updated") return decision;
    const photo = incoming.photo ? new Blob([Uint8Array.from(wardrobePhotoBytes(incoming.photo).bytes).buffer], { type: incoming.photo.mime }) : null;
    return inOwner("wardrobe", owner, "readwrite", async (tx, selected) => {
      const store = tx.objectStore("wardrobe");
      const current = await result<ClothingRow | undefined>(store.get([selected, id]));
      if (Boolean(before) !== Boolean(current) || current?.revision !== before?.revision || current?.archived ||
        JSON.stringify(current?.item) !== JSON.stringify(before?.item)) return "conflict";
      const active = (await listClothes(tx, selected)).filter(row => !row.archived);
      if (!current && active.length >= 200 || active.some(row => row.id !== id &&
        row.item.garment === incoming.item.garment && lower(row.item.label) === lower(incoming.item.label))) return "conflict";
      await result(store.put({
        owner: selected, id, item: incoming.item, archived: false, revision: crypto.randomUUID(), ...(photo ? { photo } : {}),
      } satisfies ClothingRow));
      return decision;
    });
  },
  metrics(owner: string) {
    return inOwner("metrics", owner, "readonly", async (tx, id) => ({
      metrics: (await listMetrics(tx, id)).map(row => row.definition)
        .sort((a, b) => textOrder(a.label, b.label) || textOrder(a.unit, b.unit) || a.id.localeCompare(b.id)).slice(0, maxDefinitions),
    }));
  },
  saveMetric(owner: string, input: unknown) {
    const definition = parseCustomMetricDefinition(input);
    return inOwner("metrics", owner, "readwrite", async (tx, id) => {
      const rows = await listMetrics(tx, id);
      const existing = rows.find(row => row.id === definition.id);
      if (!existing && rows.length >= maxDefinitions) throw new CustomMetricError("Your catalog already has 200 custom metrics.", 409);
      if (existing && existing.definition.unit !== definition.unit)
        throw new CustomMetricError("A metric’s unit can’t change. Create another metric for a different unit.", 409);
      if (rows.some(row => row.id !== definition.id && lower(row.definition.label) === lower(definition.label) && lower(row.definition.unit) === lower(definition.unit)))
        throw new CustomMetricError("A metric with this name and unit already exists.", 409);
      await result(tx.objectStore("metrics").put({ owner:id, id:definition.id, definition } satisfies MetricRow));
      return definition;
    });
  },
  saveWeather(owner: string, input: unknown) {
    return transact(bounded, "readwrite", async tx => insertWeather(tx, await assertOwner(tx, owner), input));
  },
  saveHousehold(input: unknown) {
    const rows = parseHouseholdObservations(input);
    return transact(bounded, "readwrite", async tx => {
      const observations = [];
      for (const row of rows) {
        const profileId = await assertOwner(tx, row.profileId);
        observations.push({ profileId, observation: await insertWeather(tx, profileId, row.input) });
      }
      return { observations };
    });
  },
  listSyncEntries(owner: string, after: Cursor) {
    return transact(["profiles", "entries"], "readonly", async tx => {
      const selected = await assertOwner(tx, owner);
      const store = tx.objectStore("entries");
      const ids = await new Promise<string[]>((resolve, reject) => {
        const cursor = store.openCursor(after ? IDBKeyRange.lowerBound(after, true) : undefined);
        const ids: string[] = [];
        cursor.onerror = () => reject(cursor.error);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return resolve(ids);
          const entry: StoredEntry = row.value;
          if (entry.owner === selected) ids.push(entry.id);
          if (ids.length > receiptPageSize) resolve(ids);
          else row.continue();
        };
      });
      const hasMore = ids.length > receiptPageSize;
      if (hasMore) ids.pop();
      return { ids, after: hasMore ? ids.at(-1) ?? null : null };
    });
  },
  syncEntry(owner: string, id: string) {
    return transact(["profiles", "entries"], "readonly", async tx => {
      const selected = await assertOwner(tx, owner);
      const entry: StoredEntry | undefined = await result(tx.objectStore("entries").get(id));
      return entry?.owner === selected ? entry : null;
    });
  },
  acceptSyncedLog(owner: string, entry: EntryRow): Promise<"inserted" | "exists" | "conflict"> {
    return transact(["profiles", "entries"], "readwrite", async tx => {
      const selected = await assertOwner(tx, owner);
      const store = tx.objectStore("entries");
      const prior: StoredEntry | undefined = await result(store.get(entry.id));
      if (prior) return prior.owner === selected && samePersonalLog(prior, entry) ? "exists" : "conflict";
      const date = entry.valid_at.toISOString();
      const saved: StoredEntry = {
        ...entry, owner: selected, location: locationKey(entry), instant: date, recorded: entry.recorded_at.toISOString(),
        ...(entry.kind === "observation" && entry.measurements.temperatureC !== undefined && (
          entry.clothing || entry.comfort || entry.layers_kept_on || entry.layers_taken_off || entry.layers_added || entry.wardrobe.length
        ) ? { outfitAt: date } : {}),
      };
      await result(store.add(saved));
      return "inserted";
    });
  },
  outfitObservations(owner: string, point: { latitude: number; longitude: number }): Promise<EntryRow[]> {
    return transact(["profiles","entries"], "readonly", async tx => {
      const key = [await assertOwner(tx, owner), locationKey(point)];
      const range = IDBKeyRange.bound([...key, ""], [...key, new Date().toISOString(), "\uffff"]);
      const index = tx.objectStore("entries").index("outfit");
      return new Promise<StoredEntry[]>((resolve, reject) => {
        const matches: StoredEntry[] = [];
        const cursor = index.openCursor(range, "prev");
        cursor.onerror = () => reject(cursor.error);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return resolve(matches);
          matches.push(row.value);
          if (matches.length >= 500) resolve(matches);
          else row.continue();
        };
      });
    });
  },
  weather(owner: string, input: unknown) {
    const { date, timezone, ...point } = parseWeatherDay(input);
    return transact(["profiles","entries"], "readonly", async tx => {
      const key = [await assertOwner(tx, owner), locationKey(point)];
      // The wider UTC range covers all civil UTC offsets and preserves repeated fall-back hours.
      const range = IDBKeyRange.bound([...key, shiftDay(date,-1)], [...key, shiftDay(date,2)]);
      const index = tx.objectStore("entries").index("timeline");
      const rows = await new Promise<StoredEntry[]>((resolve, reject) => {
        const matches: StoredEntry[] = [];
        const cursor = index.openCursor(range, "prev");
        cursor.onerror = () => reject(cursor.error);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return resolve(matches);
          const entry: StoredEntry = row.value;
          if (dateInZone(entry.valid_at, timezone) === date) matches.push(entry);
          if (matches.length > 100) resolve(matches);
          else row.continue();
        };
      });
      return { entries: rows.slice(0,100).map(weatherEntryResult), truncated: rows.length > 100 };
    });
  },
};

