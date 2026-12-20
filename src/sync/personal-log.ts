/** A personal log entry is append-only. Catalog snapshots travel with it, not the live wardrobe. */
import { checkWeatherCaptureTime, parseReplicatedEntry, weatherEntryResult, WeatherLogError, type EntryRow } from "../personal-weather/log-domain.js";
import { parseWardrobeItem, snapshotWardrobe, wardrobeRefs } from "../personal-weather/wardrobe-domain.js";
import { parseCustomMetricDefinition, snapshotCustomMetrics } from "../personal-weather/custom-metrics-domain.js";

export const personalLogSyncRoute = "/api/personal-log-sync";
export const personalLogWireLimit = 128_000;
const record = (input: unknown): Record<string, unknown> => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new WeatherLogError("Invalid personal sync record.");
  return Object.fromEntries(Object.entries(input));
};
const exactDate = (input: unknown) => {
  if (typeof input !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input))
    throw new WeatherLogError("Invalid personal sync timestamp.");
  const result = new Date(input);
  if (!Number.isFinite(+result) || result.toISOString() !== input) throw new WeatherLogError("Invalid personal sync timestamp.");
  return result;
};
export function encodePersonalLog(row: EntryRow) {
  return { version: 1, ...weatherEntryResult(row), latitude: row.latitude, longitude: row.longitude, timezone: row.timezone };
}
export function decodePersonalLog(value: unknown, now = new Date()): EntryRow {
  const { version, validAt, recordedAt, wardrobe = [], customMetrics = [], ...payload } = record(value);
  const valid = exactDate(validAt), recorded = exactDate(recordedAt);
  if (version !== 1 || +recorded > +now + 300_000 || recorded.getUTCFullYear() < 1900
    || !Array.isArray(wardrobe) || wardrobe.length > 16 || !Array.isArray(customMetrics) || customMetrics.length > 32)
    throw new WeatherLogError("Invalid personal sync record.");
  const garments = wardrobe.map(value => {
    const { state, ...item } = record(value);
    return { ...parseWardrobeItem(item), state };
  });
  const refs = wardrobeRefs(garments.map(({ id, state }) => ({ id, state })));
  const metrics = customMetrics.map(value => {
    const { value: reading, ...definition } = record(value);
    return { ...parseCustomMetricDefinition(definition), value: reading };
  });
  const entry = parseReplicatedEntry({
    ...payload, wardrobe: refs, customMetrics: metrics.map(({ id, value }) => ({ id, value })),
  }, valid.toISOString());
  checkWeatherCaptureTime(entry, recorded);
  return {
    id: entry.id, kind: entry.kind, latitude: entry.latitude, longitude: entry.longitude, timezone: entry.timezone,
    valid_at: valid, recorded_at: recorded, notes: entry.notes, activity: entry.activity, clothing: entry.clothing,
    comfort: entry.comfort, measurements: entry.measurements, marine: entry.marine, lake_ice: entry.lakeIce,
    wardrobe: snapshotWardrobe(garments, refs), custom_metrics: snapshotCustomMetrics(metrics, entry.customMetrics),
    layers_kept_on: entry.layersKeptOn, layers_taken_off: entry.layersTakenOff, layers_added: entry.layersAdded,
    hair_length: entry.hairLength, facial_hair: entry.facialHair,
  };
}
export function samePersonalLog(a: EntryRow, b: EntryRow): boolean {
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    if (value !== null && typeof value === "object")
      return "{" + Object.entries(value).sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0)
        .map(([key, item]) => JSON.stringify(key) + ":" + canonical(item)).join(",") + "}";
    return JSON.stringify(value) ?? "null";
  };
  return canonical(encodePersonalLog(a)) === canonical(encodePersonalLog(b));
}
