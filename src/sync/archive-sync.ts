/** Transfer immutable forecast captures, never mutable profile data or provider credentials. */
import { ProviderArchiveError, providerIdentity, verifyProviderRow, type ProviderArchiveRow } from "../weather/provider-archive-port.js";

export type SyncMode = "off" | "upload" | "download" | "both";
export type Cursor = string | null;
export type ReceiptIndex = { ids: string[]; after: Cursor };
export interface SyncArchive {
  list(after: Cursor): Promise<ReceiptIndex>;
  read(id: string): Promise<ProviderArchiveRow | null>;
  accept(row: ProviderArchiveRow): Promise<"inserted" | "exists">;
}
export const receiptPageSize = 64;
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const checksum = /^[0-9a-f]{64}$/;
export const isReceiptId = (input: unknown): input is string => typeof input === "string" && idPattern.test(input);
export const weatherSyncUrls = [
  "https://api.open-meteo.com/v1/forecast",
  "https://archive-api.open-meteo.com/v1/archive",
  "https://previous-runs-api.open-meteo.com/v1/forecast",
  "https://historical-forecast-api.open-meteo.com/v1/forecast",
  "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py",
] as const;
export const weatherSyncRoute = "/api/weather-archive-sync";
export const onlyWeatherProvider = (url: URL) => !url.username && !url.password && !url.port && !url.hash
  && (weatherSyncUrls as readonly string[]).includes(url.origin + url.pathname);
const arrayToBase64 = (bytes: Uint8Array) => {
  let value = "";
  for (let i = 0; i < bytes.length; i += 0x4000) value += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  return btoa(value);
};
export function encodeReceipt(row: ProviderArchiveRow) {
  return { version: 1, ...row.receipt, byteLength: row.payload.byteLength, gzip: arrayToBase64(row.payload.gzip) };
}
export async function decodeReceipt(input: unknown): Promise<ProviderArchiveRow> {
  const invalid = () => new ProviderArchiveError("Invalid or unsupported weather sync receipt.", "weather_sync_invalid");
  if (!input || typeof input !== "object") throw invalid();
  const { version, id, key, providerUrl, retrievedAt, expires, status, contentType, checksum: hash, byteLength, gzip } = input as Record<string, unknown>;
  if (version !== 1 || !isReceiptId(id) || typeof key !== "string" || !checksum.test(key)
    || typeof hash !== "string" || !checksum.test(hash) || typeof providerUrl !== "string" || providerUrl.length > 4096
    || typeof retrievedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(retrievedAt)
    || !Number.isFinite(Date.parse(retrievedAt)) || typeof expires !== "number" || !Number.isSafeInteger(expires)
    || expires < Date.parse(retrievedAt) || expires > Date.parse(retrievedAt) + 366 * 86_400_000
    || typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 299
    || (contentType !== null && (typeof contentType !== "string" || contentType.length > 255))
    || typeof byteLength !== "number" || !Number.isInteger(byteLength) || byteLength < 0 || byteLength > 4_194_304
    || typeof gzip !== "string" || gzip.length > 5_600_000) throw invalid();
  let bytes: Uint8Array;
  try {
    const url = new URL(providerUrl);
    if (!onlyWeatherProvider(url) || (await providerIdentity(url)).url !== providerUrl) throw invalid();
    bytes = Uint8Array.from(atob(gzip), c => c.charCodeAt(0));
  } catch { throw invalid(); }
  const row: ProviderArchiveRow = {
    receipt: { id, key, checksum: hash, providerUrl, retrievedAt, expires, status, contentType },
    payload: { checksum: hash, gzip: bytes, byteLength },
  };
  await verifyProviderRow(row);
  return row;
}

export async function transferArchive(source: SyncArchive, target: SyncArchive, signal?: AbortSignal) {
  let after: Cursor = null, inserted = 0, existing = 0;
  do {
    signal?.throwIfAborted();
    const page = await source.list(after);
    const ids = page.ids;
    if (ids.length > receiptPageSize || ids.some((id, i) => !isReceiptId(id)
      || ((i ? ids[i-1] : after) ?? "") >= id)
      || (page.after !== null && (!ids.length || page.after !== ids[ids.length-1])))
      throw new Error("The archive returned an invalid receipt page.");
    for (const id of ids) {
      signal?.throwIfAborted();
      const row = await source.read(id);
      if (!row || row.receipt.id !== id) throw new Error("A listed weather receipt was missing.");
      if (await target.accept(row) === "inserted") inserted++;
      else existing++;
    }
    after = page.after;
  } while (after !== null);
  return { inserted, existing };
}

export async function syncArchives(mode: SyncMode, ports: {
  local: SyncArchive; importedOnHost: SyncArchive; host: SyncArchive; importedOnBrowser: SyncArchive;
}, signal?: AbortSignal) {
  const up = mode === "both" || mode === "upload";
  const down = mode === "both" || mode === "download";
  return {
    uploaded: up ? await transferArchive(ports.local, ports.importedOnHost, signal) : null,
    downloaded: down ? await transferArchive(ports.host, ports.importedOnBrowser, signal) : null,
  };
}
