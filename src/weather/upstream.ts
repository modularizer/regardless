/** Shared bounded fetch pipeline. Every provider response must go through the selected archive. */
import { browserOfflineArchive, getArchivedProviderResponse, providerDatabase, saveProviderResponse } from "./provider-archive.js";

import { boundedBytes } from "./provider-archive-port.js";

type Cached = {
  receiptId?: string;
  body: string;
  retrievedAt: string;
  expires: number;
  status?: number;
  contentType?: string | null;
  stale?: boolean;
};
export class ProviderHttpError extends Error {
  constructor(
    host: string,
    readonly status: number,
  ) {
    super(host + " returned " + status);
  }
}

const pending = new Map<string, Promise<Cached>>();
const maxBody = 2_000_000;
const hour = 3_600_000;
const openMeteoStarts: number[] = [];
const usgsStarts: number[] = [];
function reserve(url: URL) {
  const usgs = url.hostname === "epqs.nationalmap.gov";
  if (!usgs && !url.hostname.endsWith(".open-meteo.com")) return;
  const starts = usgs ? usgsStarts : openMeteoStarts;
  const now = Date.now();
  while (starts[0] !== undefined && starts[0] <= now - hour) starts.shift();
  if (starts.length >= (usgs ? 90 : 45)) throw new Error(usgs ? "Terrain request budget reached" : "Open-Meteo request budget reached");
  starts.push(now);
}

export async function getSource(
  url: URL,
  ttl: number,
  options: { maxBytes?: number; timeout?: number; accept?: string; settledArchive?: boolean; braveSearchToken?: string } = {},
): Promise<Cached> {
  if (options.braveSearchToken && (browserOfflineArchive || url.origin !== "https://api.search.brave.com" || url.pathname !== "/res/v1/web/search"))
    throw new Error("The web search credential is not valid for this endpoint.");
  const key = url.href + "\n" + (options.maxBytes ?? maxBody) + "\n" + (options.accept ?? "") + "\n" + (options.settledArchive === true ? "settled" : "fresh");
  const existing = pending.get(key);
  if (existing) return existing;
  if (pending.size >= 15) throw new Error("Weather sources are busy");
  const work = (async () => {
    const db = providerDatabase();
    const cached = await getArchivedProviderResponse(db, url, undefined, options.settledArchive === true);
    const decode = (entry: NonNullable<typeof cached>, stale = false): Cached => ({
      receiptId: entry.id,
      body: new TextDecoder().decode(entry.body),
      retrievedAt: entry.retrievedAt,
      expires: entry.expires,
      status: entry.status,
      contentType: entry.contentType,
      ...(stale ? { stale } : {}),
    });
    if (cached && cached.body.length <= (options.maxBytes ?? maxBody)) return decode(cached);
    reserve(url);
    let response: Response, body: Uint8Array;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(options.timeout ?? 15_000),
        redirect: "error",
        ...(browserOfflineArchive
          ? { credentials: "omit" }
          : {
              headers: {
                "User-Agent": "Regardless/0.1 (+https://github.com/modularizer/regardless)",
                ...(options.accept ? { Accept: options.accept } : {}),
                ...(options.braveSearchToken ? { "X-Subscription-Token": options.braveSearchToken } : {}),
              },
            }),
      });
      if (!response.ok || (!response.body && response.status !== 204)) throw new ProviderHttpError(url.hostname, response.status);
      body = response.body ? await boundedBytes(response.body, options.maxBytes ?? maxBody) : new Uint8Array();
    } catch (error) {
      if (!browserOfflineArchive) throw error;
      const last = await getArchivedProviderResponse(db, url, undefined, true);
      if (last && last.body.length <= (options.maxBytes ?? maxBody)) return decode(last, true);
      throw error;
    }
    const now = Date.now();
    const declared = url.hostname === "api.met.no" ? Date.parse(response.headers.get("expires") ?? "") : 0;
    const row = await saveProviderResponse(db, url, {
      body,
      retrievedAt: new Date(now).toISOString(),
      expires: Math.max(now + ttl, Number.isFinite(declared) ? declared : 0),
      status: response.status,
      contentType: response.headers.get("content-type"),
    });
    return decode(row);
  })();
  pending.set(key, work);
  try {
    return await work;
  } finally {
    pending.delete(key);
  }
}

export function sourceURL(base: string, query: Record<string, string | number>): URL {
  const url = new URL(base);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  return url;
}
