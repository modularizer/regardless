/** Shared units, valid-time semantics, and comparison math for forecast history. */
import type { Condition } from "./conditions.js";

export const metrics = ["temperature_2m", "precipitation", "wind_speed_10m"] as const;
export type Metric = (typeof metrics)[number];
export interface Place {
  name: string;
  region: string;
  population?: number;
  featureCode?: string;
  latitude: number;
  longitude: number;
  timezone: string;
}
export const models = [
  ["gfs_seamless", "NOAA · GFS"],
  ["ecmwf_ifs025", "ECMWF · IFS"],
  ["icon_seamless", "DWD · ICON"],
  ["gem_seamless", "ECCC · GEM"],
  ["jma_seamless", "JMA"],
  ["ukmo_seamless", "UK Met Office"],
] as const;
export type SeriesKind = "forecast" | "archived-run" | "archived-lead" | "local-capture" | "reanalysis" | "station";
export interface WeatherParameters {
  condition?: Condition;
  cloudPercent?: number;
  precipitationMm?: number;
  precipitationProbability?: number;
  windKmh?: number;
  windFromDegrees?: number;
  gustKmh?: number;
  daylight?: "day" | "night" | "twilight";
}
export interface Point {
  time: string;
  value: number | null;
  weather?: WeatherParameters;
}
export interface Series {
  id: string;
  label: string;
  kind: SeriesKind;
  leadDays: number | null;
  issuedAt: string | null;
  initializedAt?: string;
  retrievedAt: string;
  provider: string;
  points: Point[];
}
export interface WeatherDay {
  date: string;
  timezone: string;
  metric: Metric;
  unit: string;
  series: Series[];
  notices: string[];
  runAt?: string;
}
export const units: Record<Metric, string> = { temperature_2m: "°C", precipitation: "mm", wind_speed_10m: "km/h" };
export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}
export function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
export function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
export function utcHour(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:00(?::00(?:\.000)?)?Z?$/.test(value)) return null;
  const t = new Date(value.endsWith("Z") ? value : value + "Z");
  return Number.isNaN(+t) ? null : t.toISOString();
}
export function shiftDay(date: string, days: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}
export function dateInZone(instant: string | Date, timezone: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(instant),
  );
}
export function validDay(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && shiftDay(date, 0) === date;
}
export function sameDay(points: Point[], date: string, timezone: string): Point[] {
  const formatter = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  return points.filter((p) => formatter.format(new Date(p.time)) === date).sort((a, b) => a.time.localeCompare(b.time));
}
