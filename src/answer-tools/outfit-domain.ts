/** Read-only outfit suggestion from private, self-reported observations. */
import type { WardrobeSnapshot } from "../personal-weather/wardrobe.js";

export class OutfitInputError extends Error {
  readonly status = 400;
}
type Comfort = "just-right" | "cold" | "warm" | null;
type Conditions = { temperatureC: number; activity?: string; windSpeedKmh?: number; precipitationMm?: number };
type OutfitInput = Conditions & { latitude: number; longitude: number };
type OptionalCondition = "windSpeedKmh" | "precipitationMm" | "activity";
export interface OutfitObservation {
  id: string;
  valid_at: Date;
  measurements: Record<string, unknown>;
  activity: string;
  comfort: Comfort;
  clothing: string;
  layers_kept_on: string;
  layers_taken_off: string;
  layers_added: string;
  notes: string;
  wardrobe?: WardrobeSnapshot[];
}
export interface Evidence {
  id: string;
  observedAt: string;
  temperatureC: number;
  windSpeedKmh?: number;
  precipitationMm?: number;
  activity: string;
  comfort: Comfort;
  clothing: string;
  layersKeptOn: string;
  layersTakenOff: string;
  layersAdded: string;
  notes: string;
  missingConditions: OptionalCondition[];
  wardrobe?: WardrobeSnapshot[];
}

function boundedNumber(value: unknown, field: string, low: number, high: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < low || value > high) {
    throw new OutfitInputError(`Enter a valid ${field}.`);
  }
  return value;
}
export function parseOutfitInput(value: unknown): OutfitInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new OutfitInputError("Choose a place and temperature.");
  const input = value as Record<string, unknown>;
  const result: OutfitInput = {
    latitude: boundedNumber(input.latitude, "latitude", -90, 90),
    longitude: boundedNumber(input.longitude, "longitude", -180, 180),
    temperatureC: boundedNumber(input.temperatureC, "temperature in Celsius", -120, 100),
  };
  if (input.windSpeedKmh !== undefined) result.windSpeedKmh = boundedNumber(input.windSpeedKmh, "wind speed in km/h", 0, 600);
  if (input.precipitationMm !== undefined)
    result.precipitationMm = boundedNumber(input.precipitationMm, "precipitation amount in mm", 0, 5_000);
  if (input.activity !== undefined) {
    if (typeof input.activity !== "string" || input.activity.length > 300 || /[\x00-\x1f]/.test(input.activity)) {
      throw new OutfitInputError("Enter an activity of up to 300 characters.");
    }
    const activity = input.activity.trim();
    if (activity) result.activity = activity;
  }
  return result;
}
function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
function key(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}
function items(text: string): string[] {
  return text
    .split(/[,;\n]|\s+and\s+/i)
    .map((value) => value.trim())
    .filter(Boolean);
}
/** Retain items explicitly worn, kept on or added; do not suggest removed items. */
export function observedOutfit(row: OutfitObservation): string[] {
  const wardrobe = row.wardrobe ?? [];
  const removed = new Set(
    [...items(row.layers_taken_off), ...wardrobe.filter((item) => item.state === "removed").map((item) => item.label)].map(key),
  );
  const seen = new Set<string>();
  return [
    ...[row.clothing, row.layers_kept_on, row.layers_added].flatMap(items),
    ...wardrobe.filter((item) => item.state !== "removed").map((item) => item.label),
  ]
    .filter((item) => {
      const id = key(item);
      if (!id || seen.has(id) || removed.has(id)) return false;
      seen.add(id);
      return true;
    })
    .slice(0, 16);
}

function match(target: Conditions, row: OutfitObservation) {
  const temperatureC = number(row.measurements.temperatureC);
  if (temperatureC === undefined || Math.abs(temperatureC - target.temperatureC) > 4 || !Number.isFinite(+row.valid_at)) return undefined;
  const wind = number(row.measurements.windSpeedKmh),
    rain = number(row.measurements.precipitationMm);
  const unknown: OptionalCondition[] = [];
  let distance = Math.abs(temperatureC - target.temperatureC) / 4;
  if (target.activity) {
    if (!row.activity.trim()) unknown.push("activity");
    else if (key(target.activity) !== key(row.activity)) return undefined;
  }
  if (target.windSpeedKmh !== undefined) {
    if (wind === undefined) unknown.push("windSpeedKmh");
    else if (Math.abs(wind - target.windSpeedKmh) > 12) return undefined;
    else distance += Math.abs(wind - target.windSpeedKmh) / 12;
  }
  if (target.precipitationMm !== undefined) {
    if (rain === undefined) unknown.push("precipitationMm");
    else if (rain > 0 !== target.precipitationMm > 0) return undefined;
  }
  const evidence: Evidence = {
    id: row.id,
    observedAt: row.valid_at.toISOString(),
    temperatureC,
    ...(wind === undefined ? {} : { windSpeedKmh: wind }),
    ...(rain === undefined ? {} : { precipitationMm: rain }),
    activity: row.activity,
    comfort: row.comfort,
    clothing: row.clothing,
    layersKeptOn: row.layers_kept_on,
    layersTakenOff: row.layers_taken_off,
    layersAdded: row.layers_added,
    notes: row.notes,
    missingConditions: unknown,
    ...(row.wardrobe?.length ? { wardrobe: row.wardrobe } : {}),
  };
  return { evidence, items: observedOutfit(row), distance: distance + unknown.length * 2 };
}
export function evaluateOutfit(input: unknown, rows: readonly OutfitObservation[]) {
  const { latitude: _latitude, longitude: _longitude, ...target } = parseOutfitInput(input);
  const matches = rows
    .flatMap((row) => {
      const item = match(target, row);
      return item ? [item] : [];
    })
    .sort((a, b) => a.distance - b.distance || b.evidence.observedAt.localeCompare(a.evidence.observedAt));
  const comfortCount = (comfort: Comfort) => matches.filter((m) => m.evidence.comfort === comfort).length;
  const counts = {
    reviewed: rows.length,
    similar: matches.length,
    justRight: comfortCount("just-right"),
    cold: comfortCount("cold"),
    warm: comfortCount("warm"),
    unrated: comfortCount(null),
  };
  const suitable = matches.filter((m) => m.items.length > 0 && m.evidence.comfort === "just-right");
  const best = suitable[0];
  const evidence = [
    ...(best ? [best.evidence] : []),
    ...matches
      .filter((m) => m !== best)
      .slice(0, best ? 4 : 5)
      .map((m) => m.evidence),
  ];
  const reason = best
    ? best.evidence.missingConditions.length
      ? "The closest comfortable outfit is from a partially comparable observation. Some requested conditions were not recorded."
      : suitable.length === 1
        ? "One comparable observation reports feeling just right. Use that outfit as a starting point, not a rule."
        : "This is the closest outfit you logged as just right under comparable conditions."
    : matches.length
      ? "Similar observations exist, but none record both a usable outfit and a just-right comfort rating."
      : "There are no recent personal observations at this place that match the requested conditions.";
  const designed = (best?.evidence.wardrobe ?? [])
    .filter((item) => item.state !== "removed" && best?.items.includes(item.label))
    .map(({ label, garment, color, accentColor, pattern, cut }) => ({
      label,
      garment,
      pattern,
      ...(color ? { color } : {}),
      ...(accentColor ? { accentColor } : {}),
      ...(cut ? { cut } : {}),
    }));
  return {
    status: best ? ("suggested" as const) : ("insufficient" as const),
    basis: "recent-local-observations" as const,
    reason,
    target,
    counts,
    evidence,
    outfit: best ? { items: best.items, observationId: best.evidence.id, ...(designed.length ? { garments: designed } : {}) } : null,
  };
}
