/** Opt-in browser forecast notices based only on archived Open-Meteo GFS captures. */
import {
  assessForecastChange, ForecastChangeWatchError, idValue, maxForecastWatches,
  parseForecastWatchDraft, watchFreshnessMs, type ForecastWatchReading,
} from "../answer-tools/forecast-watch-domain.js";
import { readLiveModel, weeklyModelUrl } from "../answer-tools/weekly-forecast-domain.js";
import { locationKey } from "../archive/location-key.js";
import { dateInZone, record, shiftDay } from "../weather/model.js";
import { parseHourly } from "../weather/providers.js";
import { localPersonal } from "./personal-store.js";
import { readBrowserProviderRevisions, subscribeBrowserProviderCaptures, type ProviderReceipt } from "./provider-weather-runtime.js";
import {
  activeRange, recentByOwner, requireWatch, watchRequest, watchTransaction,
  type BrowserWatch, type BrowserWatchNotice,
} from "./forecast-watch-storage.js";

const source = "Open-Meteo · GFS";
const safeWatch = ({ owner: _owner, location: _location, enabled: _enabled, cursorAt: _cursor, baseline, ...publicWatch }: BrowserWatch) =>
  ({ ...publicWatch, source, baselineReady: baseline !== null });
const safePoint = (point: ForecastWatchReading) =>
  ({ captureId: point.id, retrievedAt: point.at.toISOString(), issuedAt: point.issuedAt, value: point.value });

async function assertOwner(owner: string) {
  const { profiles } = await localPersonal.profiles();
  if (!profiles.some(profile => profile.id === owner)) throw new ForecastChangeWatchError("That household profile is not available.", 404);
}

function inputReading(receipt: ProviderReceipt, targetAt: string): ForecastWatchReading | null {
  if (receipt.retrievedAt >= targetAt) return null;
  const hourly = record(record(JSON.parse(new TextDecoder().decode(receipt.body))).hourly);
  const matches = parseHourly(hourly, "temperature_2m_gfs_seamless").filter(point => point.time === targetAt);
  const value = matches.length === 1 ? matches[0]?.value : null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < -120 || value > 80) return null;
  return { id: receipt.id, value, at: new Date(receipt.retrievedAt), issuedAt: null };
}

type Location = Pick<BrowserWatch, "latitude" | "longitude" | "timezone">;
const recentUrls = (place: Location, asOf: Date) => {
  const today = dateInZone(asOf, place.timezone);
  return [shiftDay(today, -1), today].map(day => weeklyModelUrl(place, day, "temperature"));
};

async function recentReadings(place: Location & { targetAt: string }, now: Date) {
  const from = new Date(+now - watchFreshnessMs);
  const groups = await Promise.all(recentUrls(place, now).map(url => readBrowserProviderRevisions(url, from, now)));
  return groups.flatMap(rows => rows.flatMap(row => inputReading(row, place.targetAt) ?? []))
    .sort((a, b) => +a.at - +b.at || a.id.localeCompare(b.id));
}

async function create(owner: string, input: unknown) {
  const now = new Date(), stamp = now.toISOString();
  const plan = parseForecastWatchDraft(input, now);
  const place = { ...plan, latitude: Number(plan.latitude.toFixed(4)), longitude: Number(plan.longitude.toFixed(4)) };
  const location = locationKey(place);
  const initial = (await recentReadings(place, now)).at(-1) ?? null;
  return watchTransaction(["watches"], "readwrite", async tx => {
    const store = tx.objectStore("watches");
    const active: BrowserWatch[] = await watchRequest(store.index("activeOwner").getAll(activeRange(owner, stamp)));
    const existing = active.find(row => row.location === location && row.targetAt === place.targetAt);
    if (existing) {
      if (existing.thresholdC === place.thresholdC) return safeWatch(existing);
      throw new ForecastChangeWatchError("An active watch already exists for this location and hour.", 409);
    }
    if (active.length >= maxForecastWatches) throw new ForecastChangeWatchError("Stop a forecast watch before adding another.", 409);
    const watch: BrowserWatch = {
      ...place, owner, location, id: crypto.randomUUID(), enabled: 1, createdAt: stamp,
      cursorAt: stamp, checkedAt: initial ? stamp : null, stoppedAt: null, baseline: initial,
    };
    await watchRequest(store.add(watch));
    return safeWatch(watch);
  });
}

async function commitReadings(owner: string, id: string, readings: ForecastWatchReading[], now: Date) {
  const stamp = now.toISOString();
  return watchTransaction(["watches", "notices"], "readwrite", async tx => {
    const watch = await requireWatch(tx, owner, id);
    if (!watch.enabled || watch.targetAt <= stamp) return safeWatch(watch);
    for (const reading of readings) {
      const captured = reading.at.toISOString();
      // The stop/expiry check, cursor and matching notice share one serialized transaction.
      if (captured <= watch.cursorAt || captured >= watch.targetAt || captured > stamp || +now - +reading.at > watchFreshnessMs) continue;
      watch.cursorAt = captured;
      const change = assessForecastChange(watch.baseline, reading, watch.thresholdC);
      if (change === "ignore") continue;
      if (change === "notice" && watch.baseline) {
        const entry: BrowserWatchNotice = {
          id: crypto.randomUUID(), owner, watchId: id, targetAt: watch.targetAt, timezone: watch.timezone,
          latitude: watch.latitude, longitude: watch.longitude, detectedAt: stamp, previous: watch.baseline, current: reading,
        };
        await watchRequest(tx.objectStore("notices").add(entry));
      }
      watch.baseline = reading;
    }
    watch.checkedAt = stamp > (watch.checkedAt ?? "") ? stamp : watch.checkedAt;
    await watchRequest(tx.objectStore("watches").put(watch));
    return safeWatch(watch);
  });
}

// The archive receipt itself is durable. Reconcile neighboring date keys after a
// committed fetch to recover from interrupted work or another tab's concurrent updates.
subscribeBrowserProviderCaptures(async (url, receipt) => {
  if (url.origin !== "https://api.open-meteo.com" || url.pathname !== "/v1/forecast" ||
      url.searchParams.get("hourly") !== "temperature_2m" || !url.searchParams.has("start_date")) return;
  const latitude = Number(url.searchParams.get("latitude")), longitude = Number(url.searchParams.get("longitude"));
  if (!url.searchParams.has("latitude") || !url.searchParams.has("longitude") ||
      !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return;
  const now = new Date();
  const watches = await watchTransaction(["watches"], "readonly", tx =>
    watchRequest<BrowserWatch[]>(tx.objectStore("watches").index("activeLocation")
      .getAll(activeRange(locationKey({ latitude, longitude }), now.toISOString()))),
  );
  const received = new Date(receipt.retrievedAt);
  const matching = watches.filter(watch => receipt.retrievedAt > watch.cursorAt && recentUrls(watch, received).some(candidate => candidate.href === url.href));
  const work = new Map<string, Promise<ProviderReceipt[]>>();
  for (const watch of matching) {
    const receipts = recentUrls(watch, now).map(candidate => {
      const key = candidate.href;
      let group = work.get(key);
      if (!group) {
        group = readBrowserProviderRevisions(candidate, new Date(+now - watchFreshnessMs), now);
        work.set(key, group);
      }
      return group;
    });
    const relevant = (await Promise.all(receipts)).flat().flatMap(row => inputReading(row, watch.targetAt) ?? [])
      .sort((a, b) => +a.at - +b.at || a.id.localeCompare(b.id));
    await commitReadings(watch.owner, watch.id, relevant, now);
  }
});

export function browserWatchHandler(route: string, method: string, owner: string) {
  if (method === "GET" && route === "forecastChangeWatches") return async () => {
    await assertOwner(owner);
    return { watches: (await recentByOwner<BrowserWatch>("watches", "ownerCreated", owner, 100)).map(safeWatch) };
  };
  if (method === "GET" && route === "forecastChangeNotices") return async () => {
    await assertOwner(owner);
    const rows = await recentByOwner<BrowserWatchNotice>("notices", "ownerDetected", owner, 100);
    return { notices: rows.map(({ owner: _owner, previous, current, ...entry }) => ({
      ...entry, source, unit: "°C", previous: safePoint(previous), current: safePoint(current),
      changeC: Math.round((current.value - previous.value) * 1e6) / 1e6,
    })) };
  };
  if (method !== "POST") return undefined;
  if (route === "createForecastChangeWatch") return async (input: unknown) => {
    await assertOwner(owner);
    return create(owner, input);
  };
  if (route !== "stopForecastChangeWatch" && route !== "checkForecastChangeWatch") return undefined;
  return async (input: unknown) => {
    await assertOwner(owner);
    const id = idValue(record(input).id);
    if (route === "stopForecastChangeWatch")
      return watchTransaction(["watches"], "readwrite", async tx => {
        const row = await requireWatch(tx, owner, id);
        row.enabled = 0;
        row.stoppedAt ??= new Date().toISOString();
        await watchRequest(tx.objectStore("watches").put(row));
        return safeWatch(row);
      });
    const row = await watchTransaction(["watches"], "readonly", tx => requireWatch(tx, owner, id));
    if (!row.enabled || Date.parse(row.targetAt) <= Date.now()) throw new ForecastChangeWatchError("This watch has ended.", 409);
    const snapshot = await readLiveModel(row, dateInZone(new Date(), row.timezone), "temperature").catch(() => null);
    const now = new Date();
    const result = await commitReadings(owner, id, await recentReadings(row, now), now);
    return { watch: result, refreshed: Boolean(snapshot && !snapshot.stale) };
  };
}
