import { record } from "../weather/model.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { downloadedArchiveName, IndexedDbProviderStore } from "../browser/indexeddb-weather.js";
import { decodeReceipt, encodeReceipt, isReceiptId, receiptPageSize, type ReceiptIndex, syncArchives, weatherSyncRoute, type SyncArchive, type SyncMode } from "./archive-sync.js";

export function syncEndpoint(value: string, route = weatherSyncRoute): URL {
  const url = new URL(value);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && (!local || url.protocol !== "http:"))
      || url.username || url.password || url.search || url.hash || url.pathname !== "/")
    throw new Error("Enter the server’s HTTPS origin without a path.");
  return new URL(route, url);
}
export function syncClient(url: URL, token: string, limit: number, signal?: AbortSignal) {
  return async (query: URLSearchParams, body?: string) => {
    const target = new URL(url);
    target.search = query.toString();
    const timeout = AbortSignal.timeout(30_000);
    const response = await fetch(target, {
      credentials: "omit", cache: "no-store", redirect: "error",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/octet-stream" } : {}) },
      ...(body ? { method: "POST", body } : {}),
    });
    if (!response.ok) throw new Error("The sync server returned " + response.status + ".");
    if (!response.body) throw new Error("The server returned no archive response.");
    return record(JSON.parse(new TextDecoder().decode(await boundedBytes(response.body, limit))));
  };
}

/** Narrow an untrusted receipt index before passing it to a typed archive port. */
export function decodeReceiptIndex(input: unknown): ReceiptIndex {
  const { ids, after } = record(input);
  if (!Array.isArray(ids) || ids.length > receiptPageSize || !ids.every(isReceiptId) ||
      ids.some((id, index) => index > 0 && ids[index - 1]! >= id) ||
      (after !== null && (!isReceiptId(after) || after !== ids.at(-1))))
    throw new Error("The sync server returned an invalid page.");
  return { ids, after };
}

export async function browserWeatherSync(value: string, token: string, mode: SyncMode, signal?: AbortSignal) {
  if (mode === "off") return { uploaded: null, downloaded: null };
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Enter the host’s weather sync token.");
  const url = syncEndpoint(value);
  const local = new IndexedDbProviderStore();
  // Keep downloaded captures separate by host. Do not mislabel them as direct browser fetches.
  const downloaded = new IndexedDbProviderStore(downloadedArchiveName(url.origin));
  const call = syncClient(url, token, 5_610_000, signal);
  const server: SyncArchive = {
    list: async after => decodeReceiptIndex(await call(new URLSearchParams(after ? { after } : {}))),
    read: async id => decodeReceipt(await call(new URLSearchParams({ id }))),
    accept: async row => {
      const { result } = await call(new URLSearchParams(), JSON.stringify(encodeReceipt(row)));
      if (result !== "inserted" && result !== "exists") throw new Error("The host did not acknowledge the capture.");
      return result;
    },
  };
  try { return await syncArchives(mode, { local, importedOnHost: server, host: server, importedOnBrowser: downloaded }, signal); }
  finally { await Promise.all([local.close(), downloaded.close()]); }
}
