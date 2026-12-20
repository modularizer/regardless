/** Aurora observation validation and rendering shared by both storage adapters. */
import { validDay } from "../weather/model.js";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sightings = ["seen", "not-seen", "uncertain"] as const;
const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW", "overhead"] as const;
const brightnesses = ["faint", "moderate", "bright"] as const;
const placeKeys = ["latitude", "longitude", "timezone"] as const;
const observationKeys = ["id", ...placeKeys, "observedAt", "sighting", "notes", "direction", "brightness"];
export const auroraObservationPageSize = 100;
export type Sighting = (typeof sightings)[number];
export type Direction = (typeof directions)[number];
export type Brightness = (typeof brightnesses)[number];

export class AuroraObservationError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function fields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((k) => !allowed.includes(k))) {
    throw new AuroraObservationError("Unknown or malformed aurora observation fields.");
  }
  return input as Record<string, unknown>;
}
function coordinate(input: unknown, limit: number, query: boolean): number {
  const value = query && typeof input === "string" && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(input) ? Number(input) : input;
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new AuroraObservationError("Choose a valid observation location.");
  }
  return value === 0 ? 0 : value;
}
function place(input: Record<string, unknown>, query = false) {
  const { latitude, longitude, timezone } = input;
  if (typeof timezone !== "string" || timezone.length > 64 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timezone)) {
    throw new AuroraObservationError("Choose a valid time zone.");
  }
  let canonicalTimeZone: string;
  try {
    canonicalTimeZone = new Intl.DateTimeFormat("en", { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    throw new AuroraObservationError("Choose a valid time zone.");
  }
  return { latitude: coordinate(latitude, 90, query), longitude: coordinate(longitude, 180, query), timezone: canonicalTimeZone };
}
function member<T extends string>(values: readonly T[], input: unknown): T | undefined {
  return values.find((value) => value === input);
}

/** Require an explicit offset. An ISO offset disambiguates a repeated local hour. */
export function parseAuroraObservation(input: unknown) {
  const row = fields(input, observationKeys);
  const { id, observedAt, notes = "" } = row;
  if (typeof id !== "string" || !uuid.test(id)) throw new AuroraObservationError("Invalid aurora observation ID.");
  const timing =
    typeof observedAt === "string"
      ? /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.exec(
          observedAt,
        )
      : null;
  if (!timing || !timing[1] || timing[1].slice(0, 4) < "1900" || !validDay(timing[1]) || typeof observedAt !== "string") {
    throw new AuroraObservationError("Enter a valid observation time with its UTC offset.");
  }
  const time = new Date(observedAt);
  if (!Number.isFinite(+time)) throw new AuroraObservationError("Enter a valid observation time with its UTC offset.");
  const sighting = member(sightings, row.sighting);
  if (!sighting) throw new AuroraObservationError("Choose seen, not seen, or uncertain.");
  if (typeof notes !== "string" || notes.length > 2000 || notes.includes("\0"))
    throw new AuroraObservationError("Notes must be 2,000 characters or fewer.");
  const direction = member(directions, row.direction);
  if (row.direction !== undefined && !direction) throw new AuroraObservationError("Choose a compass direction or overhead.");
  const brightness = member(brightnesses, row.brightness);
  if (row.brightness !== undefined && !brightness) throw new AuroraObservationError("Choose faint, moderate, or bright.");
  return {
    id,
    ...place(row),
    observedAt: time.toISOString(),
    sighting,
    notes: notes.trim(),
    direction: direction ?? null,
    brightness: brightness ?? null,
  };
}
export function parseAuroraObservationQuery(query: unknown) {
  const q = fields(query, [...placeKeys, "date"]);
  const { date } = q;
  if (typeof date !== "string" || date.slice(0, 4) < "1900" || !validDay(date)) throw new AuroraObservationError("Choose a valid day.");
  return { ...place(q, true), date };
}
export type AuroraObservationRecord = ReturnType<typeof parseAuroraObservation> & { recordedAt: string };
export function publicAuroraObservation(row: Pick<AuroraObservationRecord, "id" | "sighting" | "observedAt" | "recordedAt" | "notes" | "direction" | "brightness">) {
  return { id: row.id, sighting: row.sighting, observedAt: row.observedAt, recordedAt: row.recordedAt,
    ...(row.notes ? { notes: row.notes } : {}), ...(row.direction ? { direction: row.direction } : {}),
    ...(row.brightness ? { brightness: row.brightness } : {}) };
}
