/** Shared personal-weather business rules for PostgreSQL and IndexedDB. */
import { wardrobeRefs, type WardrobeRef, type WardrobeSnapshot } from "./wardrobe-domain.js";
import { parseMarineDetails, type MarineDetails } from "../marine/manual.js";
import { parseLakeIceDetails, type LakeIceDetails } from "./lake-ice.js";
import { parseCustomMetricReadings, type CustomMetricReading, type CustomMetricSnapshot } from "./custom-metrics-domain.js";
import { validDay } from "../weather/model.js";

const limits = {
  temperatureC: [-120, 80],
  apparentTemperatureC: [-120, 100],
  precipitationMm: [0, 5000],
  precipitationProbabilityPct: [0, 100],
  windSpeedKmh: [0, 600],
  humidityPct: [0, 100],
  visibilityKm: [0, 1000],
  snowDepthCm: [0, 2000],
} as const;
type Measurements = Partial<Record<keyof typeof limits, number>>;
type Comfort = "cold" | "just-right" | "warm";
type Kind = "observation" | "forecast";
interface Place {
  latitude: number;
  longitude: number;
  timezone: string;
}
interface Layers {
  layersKeptOn: string;
  layersTakenOff: string;
  layersAdded: string;
}
interface Hair {
  hairLength: string;
  facialHair: string;
}
export interface Entry extends Place, Layers, Hair {
  id: string;
  kind: Kind;
  customMetrics: CustomMetricReading[];
  marine: MarineDetails;
  lakeIce: LakeIceDetails;
  wardrobe: WardrobeRef[];
  validAt: string;
  notes: string;
  activity: string;
  clothing: string;
  comfort: Comfort | null;
  measurements: Measurements;
}

export class WeatherLogError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function object(input: unknown, allowed: readonly string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new WeatherLogError("Unknown or malformed weather log fields.");
  }
  return input as Record<string, unknown>;
}
function place(input: Record<string, unknown>): Place {
  const { latitude, longitude, timezone } = input;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180
  )
    throw new WeatherLogError("Choose a valid location.");
  if (typeof timezone !== "string" || !timezone || timezone.length > 64 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timezone))
    throw new WeatherLogError("Choose a valid time zone.");
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    throw new WeatherLogError("Choose a valid time zone.");
  }
  return { latitude, longitude, timezone };
}

/** Convert wall time explicitly. Reject spring gaps and fall repeats rather than storing the wrong time. */
export function resolveLocalTime(local: unknown, timezone: string) {
  if (
    typeof local !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(local) ||
    !validDay(local.slice(0, 10)) ||
    local.slice(0, 4) < "1900"
  )
    throw new WeatherLogError("Enter a valid local date and time.");
  const naive = Date.parse(local + ":00Z");
  const format = new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const wall = (t: number) => format.format(t).replace(" ", "T");
  const offsets = new Set<number>();
  for (let hour = -36; hour <= 36; hour += 3) {
    const sample = naive + hour * 3_600_000;
    offsets.add(Date.parse(wall(sample) + "Z") - sample);
  }
  const matches = [...offsets].map((offset) => naive - offset).filter((t) => wall(t) === local + ":00");
  if (matches.length !== 1)
    throw new WeatherLogError(
      matches.length
        ? "That local hour happens twice when the clock changes. Choose an unambiguous time."
        : "That local time doesn’t exist because the clock changes. Choose another time.",
    );
  return new Date(matches[0]!).toISOString();
}

export function parseEntry(input: unknown): Entry { return parseEntryFields(input); }

/** The replication protocol carries a validated UTC instant, not an ambiguous wall time. */
export function parseReplicatedEntry(input: unknown, validAt: string): Entry {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(validAt) ||
      !Number.isFinite(Date.parse(validAt)) || new Date(validAt).toISOString() !== validAt)
    throw new WeatherLogError("Invalid original entry time.");
  return parseEntryFields(input, validAt);
}
function parseEntryFields(input: unknown, validAt?: string): Entry {
  const row = object(input, [
    "id",
    "kind",
    "latitude",
    "longitude",
    "timezone",
    "localTime",
    "notes",
    "measurements",
    "activity",
    "clothing",
    "comfort",
    "layersKeptOn",
    "layersTakenOff",
    "layersAdded",
    "wardrobe",
    "hairLength",
    "facialHair",
    "marine",
    "lakeIce",
    "customMetrics",
  ]);
  const { id, kind, notes } = row;
  if (typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))
    throw new WeatherLogError("Invalid entry ID.");
  if (kind !== "observation" && kind !== "forecast") throw new WeatherLogError("Choose observation or forecast.");
  if (typeof notes !== "string" || notes.length > 3000 || notes.includes("\0"))
    throw new WeatherLogError("Notes must be 3,000 characters or fewer.");
  const activity = row.activity === undefined ? "" : row.activity;
  if (typeof activity !== "string" || activity.length > 300 || activity.includes("\0"))
    throw new WeatherLogError("Activity must be 300 characters or fewer.");
  const clothing = row.clothing === undefined ? "" : row.clothing;
  const comfort = row.comfort === undefined ? null : row.comfort;
  if (typeof clothing !== "string" || clothing.length > 300 || clothing.includes("\0"))
    throw new WeatherLogError("Clothing notes must be 300 characters or fewer.");
  if (comfort !== null && comfort !== "cold" && comfort !== "just-right" && comfort !== "warm")
    throw new WeatherLogError("Choose cold, just right, or warm.");
  const layers: Layers = { layersKeptOn: "", layersTakenOff: "", layersAdded: "" };
  for (const key of ["layersKeptOn", "layersTakenOff", "layersAdded"] as const) {
    const value = row[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.length > 300 || value.includes("\0"))
      throw new WeatherLogError("Each layer field must be 300 characters or fewer.");
    layers[key] = value.trim();
  }
  const hair: Hair = { hairLength: "", facialHair: "" };
  for (const key of ["hairLength", "facialHair"] as const) {
    const value = row[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.length > 80 || /[\u0000-\u001f\u007f]/.test(value))
      throw new WeatherLogError("Hair details must be one line and 80 characters or fewer.");
    hair[key] = value.trim();
  }
  const hasHair = Boolean(hair.hairLength || hair.facialHair);
  const hasLayers = Object.values(layers).some(Boolean);
  const wardrobe = wardrobeRefs(row.wardrobe);
  if (kind !== "observation" && (activity.trim() || clothing.trim() || comfort !== null || hasLayers || wardrobe.length || hasHair))
    throw new WeatherLogError("Activity, clothing, layers, hair and comfort belong on an observation.");
  let marine: MarineDetails, lakeIce: LakeIceDetails;
  try {
    marine = parseMarineDetails(row.marine);
    lakeIce = parseLakeIceDetails(row.lakeIce);
  } catch (error) {
    if (error instanceof Error) throw new WeatherLogError(error.message);
    throw error;
  }
  if (kind !== "observation" && Object.keys(lakeIce).length) throw new WeatherLogError("Lake ice measurements belong on an observation.");
  const customMetrics = parseCustomMetricReadings(row.customMetrics);
  const measurements: Measurements = {};
  const values = object(row.measurements, Object.keys(limits));
  for (const key of Object.keys(limits) as Array<keyof typeof limits>) {
    if (!Object.hasOwn(values, key)) continue;
    const value = values[key],
      [min, max] = limits[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
      throw new WeatherLogError("A measurement is out of range. Check its value and unit.");
    if (key === "precipitationProbabilityPct" && kind !== "forecast")
      throw new WeatherLogError("Precipitation chance belongs on a forecast.");
    measurements[key] = value === 0 ? 0 : value;
  }
  if (
    !notes.trim() &&
    !activity.trim() &&
    !clothing.trim() &&
    comfort === null &&
    !hasLayers &&
    !wardrobe.length &&
    !hasHair &&
    !Object.keys(marine).length &&
    !Object.keys(lakeIce).length &&
    !customMetrics.length &&
    !Object.keys(measurements).length
  )
    throw new WeatherLogError("Add a measurement or a note, or log an outfit detail.");
  const coordinates = place(row);
  return {
    ...coordinates,
    id,
    kind,
    notes: notes.trim(),
    activity: activity.trim(),
    clothing: clothing.trim(),
    comfort,
    ...layers,
    ...hair,
    marine,
    lakeIce,
    customMetrics,
    wardrobe,
    measurements,
    validAt: validAt ?? resolveLocalTime(row.localTime, coordinates.timezone),
  };
}

export interface EntryRow {
  id: string;
  kind: Kind;
  latitude: number;
  longitude: number;
  timezone: string;
  valid_at: Date;
  recorded_at: Date;
  notes: string;
  activity: string;
  clothing: string;
  comfort: Comfort | null;
  measurements: Measurements;
  marine: MarineDetails;
  lake_ice: LakeIceDetails;
  custom_metrics: CustomMetricSnapshot[];
  hair_length: string;
  facial_hair: string;
  layers_kept_on: string;
  layers_taken_off: string;
  layers_added: string;
  wardrobe: WardrobeSnapshot[];
}
export function weatherEntryResult(row: EntryRow) {
  return {
    id: row.id,
    kind: row.kind,
    validAt: row.valid_at.toISOString(),
    recordedAt: row.recorded_at.toISOString(),
    notes: row.notes,
    measurements: row.measurements,
    ...(row.custom_metrics.length ? { customMetrics: row.custom_metrics } : {}),
    ...(Object.keys(row.marine).length ? { marine: row.marine } : {}),
    ...(Object.keys(row.lake_ice).length ? { lakeIce: row.lake_ice } : {}),
    ...(row.activity ? { activity: row.activity } : {}),
    ...(row.clothing ? { clothing: row.clothing } : {}),
    ...(row.comfort ? { comfort: row.comfort } : {}),
    ...(row.hair_length ? { hairLength: row.hair_length } : {}),
    ...(row.facial_hair ? { facialHair: row.facial_hair } : {}),
    ...(row.layers_kept_on ? { layersKeptOn: row.layers_kept_on } : {}),
    ...(row.layers_taken_off ? { layersTakenOff: row.layers_taken_off } : {}),
    ...(row.layers_added ? { layersAdded: row.layers_added } : {}),
    ...(row.wardrobe.length ? { wardrobe: row.wardrobe } : {}),
  };
}
function orderedMeasurements(m: Measurements) {
  return Object.keys(limits).map((key) => m[key as keyof Measurements] ?? null);
}
/** jsonb can reorder object keys; spot sequence, however, stays meaningful. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => JSON.stringify(key) + ":" + canonical(child))
        .join(",") +
      "}"
    );
  return JSON.stringify(value) ?? "null";
}
export function checkWeatherRetry(existing: EntryRow, entry: Entry): void {
      if (
        existing.kind !== entry.kind ||
        existing.valid_at.toISOString() !== entry.validAt ||
        existing.latitude !== entry.latitude ||
        existing.longitude !== entry.longitude ||
        existing.timezone !== entry.timezone ||
        existing.notes !== entry.notes ||
        existing.activity !== entry.activity ||
        existing.clothing !== entry.clothing ||
        existing.comfort !== entry.comfort ||
        canonical(existing.custom_metrics.map(({ id, value }) => ({ id, value }))) !== canonical(entry.customMetrics) ||
        canonical(existing.marine) !== canonical(entry.marine) ||
        canonical(existing.lake_ice) !== canonical(entry.lakeIce) ||
        existing.hair_length !== entry.hairLength ||
        existing.facial_hair !== entry.facialHair ||
        existing.layers_kept_on !== entry.layersKeptOn ||
        existing.layers_taken_off !== entry.layersTakenOff ||
        existing.layers_added !== entry.layersAdded ||
        JSON.stringify(existing.wardrobe.map(({ id, state }) => [id, state]).sort()) !==
          JSON.stringify(entry.wardrobe.map(({ id, state }) => [id, state]).sort()) ||
        JSON.stringify(orderedMeasurements(existing.measurements)) !== JSON.stringify(orderedMeasurements(entry.measurements))
      ) {
        throw new WeatherLogError("This entry ID is already used for a different report.", 409);
      }
}
export function checkWeatherCaptureTime(entry: Entry, now: Date): void {
    const minute = Math.floor(+now / 60000),
      target = Math.floor(Date.parse(entry.validAt) / 60000);
    if (entry.kind === "observation" && target > minute) throw new WeatherLogError("An observation can’t be dated in the future.");
    if (entry.kind === "forecast" && target < minute) throw new WeatherLogError("A forecast must be for now or a future time.");
}
export function parseWeatherDay(input:unknown) {
  const p = object(input, ["latitude", "longitude", "timezone", "date"]);
  const { date } = p;
  if (typeof date !== "string" || !validDay(date) || date.slice(0, 4) < "1900") throw new WeatherLogError("Choose a valid day.");
  const latitude = typeof p.latitude === "string" && p.latitude.trim() ? Number(p.latitude) : p.latitude;
  const longitude = typeof p.longitude === "string" && p.longitude.trim() ? Number(p.longitude) : p.longitude;
  const coordinates = place({ latitude, longitude, timezone: p.timezone });
  return {...coordinates,date};
}
