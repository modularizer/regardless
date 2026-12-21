/** Build-time platform seam. Domain modules call the same shared archive and fetch pipeline. */
import {
  ProviderArchive, ProviderArchiveError, providerIdentity, verifyProviderRow, type IncomingProviderResponse, type ProviderReceipt, type ProviderDateRange,
} from "../weather/provider-archive-port.js";
import { dateInZone, record } from "../weather/model.js";
import { downloadedArchiveName, downloadedArchivePreference, IndexedDbProviderStore } from "./indexeddb-weather.js";

export { ProviderArchiveError, providerIdentity } from "../weather/provider-archive-port.js";
export type { ProviderReceipt } from "../weather/provider-archive-port.js";
export const browserOfflineArchive = true;
const local = new IndexedDbProviderStore();
let mirror: IndexedDbProviderStore | undefined;
try {
  const source = localStorage.getItem(downloadedArchivePreference);
  if (source) mirror = new IndexedDbProviderStore(downloadedArchiveName(source));
} catch { /* Local provider captures still work without sync preferences. */ }
// Newly downloaded receipts become available to this page without a reload.
globalThis.addEventListener("regardless:weather-synced", (event) => {
  if (!(event instanceof CustomEvent)) return;
  const origin = record(event.detail).origin;
  if (typeof origin !== "string" || !/^https?:\/\//.test(origin)) return;
  mirror = new IndexedDbProviderStore(downloadedArchiveName(origin));
});
const archive = new ProviderArchive({
  append: row => local.append(row),
  async latest(key, minimumExpiry) {
    const [direct, fromHost] = await Promise.all([
      local.latest(key, minimumExpiry), mirror?.latest(key, minimumExpiry),
    ]);
    if (!direct || (fromHost && fromHost.receipt.retrievedAt > direct.receipt.retrievedAt)) return fromHost ?? null;
    return direct;
  },
  async byDate(key, zone, first, last) {
    const [direct, fromHost] = await Promise.all([
      local.byDate(key, zone, first, last), mirror?.byDate(key, zone, first, last),
    ]);
    const rows = [...direct, ...fromHost ?? []].sort((a, b) => b.receipt.retrievedAt.localeCompare(a.receipt.retrievedAt));
    const dates = new Set<string>();
    return rows.filter(row => {
      const date = dateInZone(row.receipt.retrievedAt, zone);
      if (dates.has(date)) return false;
      dates.add(date);
      return true;
    });
  },
});
export function providerDatabase() { return archive; }
export async function readBrowserProviderReceipt(id: string) {
  const row = await local.read(id) ?? await mirror?.read(id);
  return row ? verifyProviderRow(row) : null;
}

async function use<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    if (error instanceof ProviderArchiveError) throw error;
    const name = error instanceof Error ? error.name : "";
    if (name === "QuotaExceededError")
      throw new ProviderArchiveError("Browser storage is full. New forecasts were not saved.", "weather_archive_quota");
    throw new ProviderArchiveError("The browser weather archive is unavailable. Check site storage permissions and retry.");
  }
}

export const getArchivedProviderResponse = (db: ProviderArchive, url: URL, scope?: string, allowExpired = false) =>
  use(() => db.read(url, scope, allowExpired));
export const getArchivedProviderRanges = (_db: ProviderArchive, range: ProviderDateRange, stableThrough: string) =>
  use(async () => [...await local.dateRanges(range, stableThrough), ...await (mirror?.dateRanges(range, stableThrough) ?? [])]
    .sort((a, b) => b.retrievedAt.localeCompare(a.retrievedAt)));
export const getProviderCapturesByDate = (db: ProviderArchive, url: URL, zone: string, first: string, last: string) =>
  use(() => db.captures(url, zone, first, last));
type CaptureListener = (url: URL, receipt: ProviderReceipt) => Promise<void>;
const listeners = new Set<CaptureListener>();
export function subscribeBrowserProviderCaptures(listener: CaptureListener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const saveProviderResponse = async (db: ProviderArchive, url: URL, input: IncomingProviderResponse, scope?: string) => {
  const receipt = await use(() => db.save(url, input, scope));
  if (!scope && receipt.status === 200) for (const listener of listeners) {
    // Derived local watch state must not prevent weather from being archived or used.
    void Promise.resolve().then(() => listener(url, receipt)).catch(() => {
      console.warn("Forecast watch evaluation could not complete. Check the watch again in the inbox.");
    });
  }
  return receipt;
};

export async function readBrowserProviderRevisions(url: URL, start: Date, asOf: Date) {
  return use(async () => {
    const { key } = await providerIdentity(url);
    const bounds = [key, start.toISOString(), asOf.toISOString(), 8] as const;
    const [direct, synced] = await Promise.all([local.revisions(...bounds), mirror?.revisions(...bounds)]);
    const sorted = [...direct, ...synced ?? []].sort((a, b) => b.receipt.retrievedAt.localeCompare(a.receipt.retrievedAt));
    return Promise.all(sorted.filter((row, i) => !i || row.receipt.checksum !== sorted[i - 1]?.receipt.checksum).slice(0, 8).map(verifyProviderRow));
  });
}
