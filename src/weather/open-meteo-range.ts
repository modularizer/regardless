/** Read time/variable coverage before fetching. Remote payloads still commit through getSource. */
import { getArchivedProviderRanges, getArchivedProviderResponse, providerDatabase } from "./provider-archive.js";
import { providerDateRange, providerIdentity, type ProviderRangeReceipt } from "./provider-archive-port.js";
import { getSource } from "./upstream.js";

type Entry = null | boolean | string | number;
type Series = Record<string, unknown>;
const dayMs = 86_400_000;
const shift = (day: string, n: number) => new Date(Date.parse(day) + n * dayMs).toISOString().slice(0, 10);
const shapeObject = (value: unknown): Series =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Series : {};
const todayAt = (now: number) => new Date(now).toISOString().slice(0, 10);
const recentDays = 10;

type RangeOptions = { maxBytes?: number; timeout?: number; accept?: string };
type ArchiveDependencies = {
  now?: () => number;
  candidates: (range: NonNullable<ReturnType<typeof providerDateRange>>, stableThrough: string) => Promise<ProviderRangeReceipt[]>;
  cached: (url: URL) => Promise<{ body: Uint8Array; expires: number } | null>;
  fetch: (url: URL, ttl: number, options?: RangeOptions) => Promise<{ body: string }>;
};
type Gap = { from: string; until: string; fields: string[] };

export async function fillOpenMeteoRange(url: URL, ttl: number, options: RangeOptions | undefined, deps: ArchiveDependencies): Promise<Series> {
  const range = providerDateRange(url);
  if (!range) return shapeObject(JSON.parse((await deps.fetch(url, ttl, options)).body));
  const { from, until, series } = range;
  const fields = [...new Set((url.searchParams.get(series) ?? "").split(","))].filter(field => /^[a-z0-9_]+$/i.test(field));
  if (!fields.length) return shapeObject(JSON.parse((await deps.fetch(url, ttl, options)).body));
  const model = url.searchParams.get("models") ?? url.searchParams.get("model");
  const now = (deps.now ?? Date.now)(), stableThrough = shift(todayAt(now), -recentDays);
  const expected = series === "hourly" ? 24 : 1;
  const dates: string[] = [];
  for (let date = from; date <= until; date = shift(date, 1)) dates.push(date);
  const data = new Map<string, Map<string, Entry>>();
  const count = new Map<string, number>();
  let header: Series | undefined;

  const countKey = (date: string, field: string) => date + "\n" + field;
  function collect(body: string, fresh: boolean) {
    const parsed = shapeObject(JSON.parse(body));
    const records = shapeObject(parsed[series]);
    if (!Array.isArray(records.time)) return;
    const columns = fields.map(field => [field, records[field] ?? (model ? records[field + "_" + model] : undefined)] as const);
    if (!header) header = parsed;
    records.time.forEach((raw, i) => {
      if (typeof raw !== "string") return;
      const date = raw.slice(0, 10);
      if (date < from || date > until || (!fresh && date > stableThrough)) return;
      if (series === "daily" ? !/^\d{4}-\d\d-\d\d$/.test(raw) :
        !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):00(?::00)?Z?$/.test(raw)) return;
      const key = series === "daily" ? raw : raw.slice(0, 16);
      let entry = data.get(key);
      for (const [field, values] of columns) {
        if (!Array.isArray(values)) continue;
        const value: unknown = values[i];
        if (value === null ? !fresh : !["string", "number", "boolean"].includes(typeof value)) continue;
        // Keep the newest known reading for each field-hour (or field-day).
        if (!entry) { entry = new Map(); data.set(key, entry); }
        const k = countKey(date, field);
        if (!entry.has(field)) {
          entry.set(field, value as Entry);
          count.set(k, (count.get(k) ?? 0) + 1);
        } else if (entry.get(field) === null && value !== null) entry.set(field, value as Entry);
      }
    });
  }
  const covered = (date: string, field: string) => (count.get(countKey(date, field)) ?? 0) >= expected;
  const includesGap = (start: string, end: string) => dates.some(date => date >= start && date <= end && fields.some(field => !covered(date, field)));
  const candidates = await deps.candidates(range, stableThrough);
  for (const item of candidates) {
    const archivedURL = new URL(item.providerUrl);
    const saved = providerDateRange(archivedURL);
    if (!saved || saved.shape !== range.shape || !includesGap(saved.from, saved.until)) continue;
    // Provenance is redacted. Reuse only when it reconstructs the original URL
    // exactly; options not present in the stored metadata must never be guessed.
    if ((await providerIdentity(archivedURL)).key !== item.key) continue;
    const receipt = await deps.cached(archivedURL);
    if (receipt) collect(new TextDecoder().decode(receipt.body), receipt.expires > now);
  }

  const gaps: Gap[] = [];
  for (const date of dates) {
    const missing = fields.filter(field => !covered(date, field));
    if (!missing.length) continue;
    const previous = gaps.at(-1);
    if (previous && shift(previous.until, 1) === date && previous.fields.join(",") === missing.join(",")) previous.until = date;
    else gaps.push({ from:date, until:date, fields:missing });
  }
  for (let i = 0; i < gaps.length; i += 2) {
    const replies = await Promise.all(gaps.slice(i, i+2).map(async gap => {
      const missing = new URL(url);
      missing.searchParams.set("start_date", gap.from);
      missing.searchParams.set("end_date", gap.until);
      missing.searchParams.set(series, gap.fields.join(","));
      return deps.fetch(missing, ttl, options);
    }));
    for (const reply of replies) collect(reply.body, true);
  }
  const stamps = [...data.keys()].sort();
  return { ...header, [series]: {
    time: stamps, ...Object.fromEntries(fields.map(field => [field, stamps.map(stamp => data.get(stamp)?.get(field) ?? null)])),
  } };
}

// A second overlapping search in this process checks again after the first commits;
// it never reuses an uncommitted or in-memory weather body.
const pendingRanges = new Map<string, Promise<void>>();
export function readOpenMeteoRange(url: URL, ttl: number, options?: RangeOptions) {
  const read = () => fillOpenMeteoRange(url, ttl, options, {
    candidates: (range, stableThrough) => getArchivedProviderRanges(providerDatabase(), range, stableThrough),
    cached: url => getArchivedProviderResponse(providerDatabase(), url, undefined, true),
    fetch: getSource,
  });
  const shape = providerDateRange(url)?.shape;
  if (!shape) return read();
  const result = (pendingRanges.get(shape) ?? Promise.resolve()).then(read);
  const ready = result.then(() => {}, () => {});
  pendingRanges.set(shape, ready);
  void ready.then(() => { if (pendingRanges.get(shape) === ready) pendingRanges.delete(shape); });
  return result;
}
