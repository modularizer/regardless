/** Shared immutable weather archive. PostgreSQL and IndexedDB implement this narrow storage port. */
const queryFields = new Set([
  "latitude",
  "longitude",
  "elevation",
  "timezone",
  "models",
  "model",
  "current",
  "daily",
  "hourly",
  "minutely_15",
  "forecast_days",
  "past_days",
  "start_date",
  "end_date",
  "start_hour",
  "end_hour",
  "run",
  "timeformat",
  "wind_speed_unit",
  "temperature_unit",
  "precipitation_unit",
  "bbox",
  "sites",
  "siteType",
  "parameterCd",
  "network",
  "station",
  "report_type",
  "year1",
  "year2",
  "month1",
  "month2",
  "day1",
  "day2",
  "data",
  "tz",
  "format",
  "f",
  "sts",
  "ets",
  "starttime",
  "endtime",
  "eventtype",
  "begin_date",
]);

export class ProviderArchiveError extends Error {
  readonly status = 503;
  constructor(
    message = "Weather archive unavailable. Check that PostgreSQL is running and that setup has been run.",
    readonly code = "weather_archive_unavailable",
  ) {
    super(message);
  }
}

export type ProviderReceipt = {
  id: string;
  body: Uint8Array;
  retrievedAt: string;
  expires: number;
  status: number;
  contentType: string | null;
};
export type IncomingProviderResponse = Omit<ProviderReceipt, "id" | "expires"> & { expires?: number };
export type ReceiptMetadata = Omit<ProviderReceipt, "body"> & { key: string; providerUrl: string; checksum: string };
export type ProviderPayload = { checksum: string; gzip: Uint8Array; byteLength: number };
export type ProviderArchiveRow = { receipt: ReceiptMetadata; payload: ProviderPayload };
export interface ProviderArchiveStore {
  latest(key: string, minimumExpiry?: number): Promise<ProviderArchiveRow | null>;
  byDate(key: string, zone: string, first: string, last: string): Promise<ProviderArchiveRow[]>;
  append(row: ProviderArchiveRow): Promise<void>;
}

export type ProviderDateRange = { shape: string; from: string; until: string; series: "daily" | "hourly" };
const rangeEndpoints = new Set([
  "https://archive-api.open-meteo.com/v1/archive",
  "https://previous-runs-api.open-meteo.com/v1/forecast",
]);
const isoDay = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString().slice(0, 10) === value);
export function providerDateRange(url: URL): ProviderDateRange | null {
  const endpoint = url.origin + url.pathname;
  const from = url.searchParams.get("start_date"), until = url.searchParams.get("end_date");
  const series = url.searchParams.has("daily") ? "daily" : "hourly";
  if (!rangeEndpoints.has(endpoint) || url.username || url.password || url.hash || !isoDay(from) || !isoDay(until) || from > until ||
    url.searchParams.getAll("start_date").length !== 1 || url.searchParams.getAll("end_date").length !== 1 ||
    url.searchParams.has("daily") === url.searchParams.has("hourly") || url.searchParams.has("timeformat") ||
    url.searchParams.getAll(series).length !== 1 || [url.searchParams.get("model"), url.searchParams.get("models")].some(value => value?.includes(",")) ||
    series === "hourly" && !["GMT", "UTC"].includes(url.searchParams.get("timezone") ?? "") ||
    ["latitude", "longitude"].some(key => !/^-?\d{1,3}(?:\.\d+)?$/.test(url.searchParams.get(key) ?? "")) ||
    [...url.searchParams.keys()].some(key => !queryFields.has(key))) return null;
  const parameters = url.search.slice(1).split("&")
    .filter(part => !/^(?:start_date|end_date)=/.test(part))
    .map(part => /^(?:daily|hourly)=/.test(part) ? series + "=" : part).sort();
  return { shape:endpoint + "?" + parameters.join("&"), from, until, series };
}

export type ProviderRangeReceipt = Pick<ReceiptMetadata, "id" | "key" | "providerUrl" | "expires" | "retrievedAt">;

const maxBytes = 4_194_304;
const sha = async (data: Uint8Array | string) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : Uint8Array.from(data);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
};

export async function providerIdentity(url: URL, scope = "") {
  const provenance = new URL(url.origin + url.pathname);
  for (const [name, value] of url.searchParams) {
    if (queryFields.has(name)) provenance.searchParams.append(name, value);
  }
  return { key: await sha(scope + "\n" + url.href), url: provenance.href.slice(0, 4096) };
}

async function gzipBytes(bytes: Uint8Array) {
  const blob = new Blob([Uint8Array.from(bytes)]);
  const stream = blob.stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function boundedBytes(stream: ReadableStream<Uint8Array>, limit: number) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let count = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > limit) {
        await reader.cancel();
        throw new Error("Weather source response exceeded size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(count);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}

export async function verifyProviderRow({ receipt, payload }: ProviderArchiveRow): Promise<ProviderReceipt> {
  const stream = new Blob([Uint8Array.from(payload.gzip)]).stream().pipeThrough(new DecompressionStream("gzip"));
  const body = await boundedBytes(stream, maxBytes);
  if (body.length !== payload.byteLength || await sha(body) !== receipt.checksum)
    throw new ProviderArchiveError("An archived weather payload failed its integrity check.");
  return { id: receipt.id, body, retrievedAt: receipt.retrievedAt, expires: receipt.expires, status: receipt.status, contentType: receipt.contentType };
}

export class ProviderArchive {
  constructor(private readonly store: ProviderArchiveStore) {}

  async read(url: URL, scope = "", allowExpired = false) {
    const { key } = await providerIdentity(url, scope);
    const result = await this.store.latest(key, allowExpired ? undefined : Date.now());
    return result ? verifyProviderRow(result) : null;
  }

  async captures(url: URL, zone: string, first: string, last: string) {
    const { key } = await providerIdentity(url);
    return Promise.all((await this.store.byDate(key, zone, first, last)).map(verifyProviderRow));
  }

  async save(url: URL, input: IncomingProviderResponse, scope = "") {
    if (input.body.length > maxBytes) throw new ProviderArchiveError("The weather response exceeded the archive payload limit.");
    const retrieved = Date.parse(input.retrievedAt);
    if (!Number.isFinite(retrieved) || (input.expires !== undefined && !Number.isFinite(input.expires))
      || !Number.isInteger(input.status) || input.status < 200 || input.status >= 300) {
      throw new ProviderArchiveError("The weather receipt contains invalid response metadata.");
    }
    const { key, url: providerUrl } = await providerIdentity(url, scope);
    const checksum = await sha(input.body);
    const receipt = {
      id: crypto.randomUUID(), key, providerUrl, checksum,
      retrievedAt: new Date(retrieved).toISOString(),
      expires: Math.max(retrieved, input.expires ?? 0),
      status: input.status, contentType: input.contentType?.slice(0, 255) ?? null,
    };
    const payload = { checksum, gzip: await gzipBytes(input.body), byteLength: input.body.length };
    // Atomic commit is the visibility boundary, including for a browser-only deployment.
    await this.store.append({ receipt, payload });
    return verifyProviderRow({ receipt, payload });
  }
}
