/** The model IDs are allowlisted. Both live and archived requests go through the PostgreSQL provider archive. */
import { models, record } from "../weather/model.js";
import { WeeklyForecastEvolutionError } from "../weather/location-query.js";

export type Model = (typeof models)[number][0];
export type ForecastSource = Model | "auto" | "blend";
export type ObservationSource = "auto" | "station" | "era5";
const blendModels: readonly Model[] = ["gfs_seamless", "ecmwf_ifs025", "icon_seamless"];
const labels = new Map<string, string>(models);

export function forecastSource(input: unknown): ForecastSource {
  const id = record(input).forecastSource ?? "auto";
  if (typeof id !== "string" || (id !== "auto" && id !== "blend" && !labels.has(id)))
    throw new WeeklyForecastEvolutionError("Choose an available forecast source.");
  return id as ForecastSource;
}
export function observationSource(input: unknown): ObservationSource {
  const id = record(input).observationSource ?? "auto";
  if (id !== "auto" && id !== "station" && id !== "era5")
    throw new WeeklyForecastEvolutionError("Choose an available past-weather source.");
  return id;
}
export function forecastModelLabel(id: Model | "auto") {
  return id === "auto" ? "Open-Meteo" : labels.get(id) + " · Open-Meteo";
}
export async function readForecastSources<T>(
  choice: ForecastSource,
  reader: (id: Model | "auto") => Promise<T>,
): Promise<{ source: string; data: T[] }> {
  if (choice !== "blend") return { source: forecastModelLabel(choice), data: [await reader(choice)] };
  const reads = await Promise.allSettled(blendModels.map((model) => reader(model)));
  const usable = reads.flatMap((entry, index) => (entry.status === "fulfilled" ? [{ id: blendModels[index]!, data: entry.value }] : []));
  if (usable.length < 2) {
    const failure = reads.find((entry) => entry.status === "rejected");
    throw failure?.reason ?? new Error("At least two forecast models are needed for a blend.");
  }
  return { source: "Blend · " + usable.map(({ id }) => labels.get(id)).join(", "), data: usable.map(({ data }) => data) };
}

/** Single-model responses are usually unsuffixed, but accept the explicit form as well. */
export function modelFields(value: unknown, model: Model | "auto") {
  const input = record(value);
  if (model === "auto") return input;
  const normalized = { ...input };
  const suffix = "_" + model;
  for (const [key, entry] of Object.entries(input)) if (key.endsWith(suffix)) normalized[key.slice(0, -suffix.length)] = entry;
  return normalized;
}

export function groupedBy<T>(series: Iterable<T[]>, keyOf: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const values of series) {
    const keys = new Set<string>();
    for (const value of values) {
      const key = keyOf(value);
      if (keys.has(key)) continue; // one vote per source for a target time
      keys.add(key);
      const group = groups.get(key) ?? [];
      group.push(value);
      groups.set(key, group);
    }
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}
export function average(samples: unknown[]) {
  const numbers = samples.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return numbers.length >= 2 ? Math.round((numbers.reduce((a, b) => a + b, 0) / numbers.length) * 10) / 10 : null;
}
export function agreement<T extends string>(samples: (T | null | undefined)[]): T | null {
  const counts = new Map<T, number>();
  for (const s of samples) if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
  const [[top, count] = [null, 0], [, next = 0] = []] = [...counts].sort((a, b) => b[1] - a[1]);
  return count > next && count >= 2 ? top : null;
}

export function blendDates<T extends { date: string; high: number | null; low?: number | null; precipitationMm?: number | null }>(
  series: T[][],
) {
  return groupedBy(series, (reading) => reading.date).map(([date, readings]) => ({
    date,
    high: average(readings.map((day) => day.high)),
    low: average(readings.map((day) => day.low)),
    precipitationMm: average(readings.map((day) => day.precipitationMm)),
    readings,
  }));
}
