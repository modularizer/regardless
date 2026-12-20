/** Shared validation and spatial summaries for hosted and browser reports. */
import { validDay } from "../weather/model.js";

type Kind = "condition" | "grooming";
export interface Point {
  latitude: number;
  longitude: number;
}
export interface RoutePoint extends Point {
  elevationM?: number;
  time?: string;
}
export interface Metric {
  name: string;
  unit: string;
  value: number;
}
const trailCrowds = ["empty", "quiet", "busy", "packed"] as const;
const parkingCrowds = ["plenty", "filling", "nearly-full", "full"] as const;
export interface Crowds {
  trail?: (typeof trailCrowds)[number];
  parking?: (typeof parkingCrowds)[number];
}
export interface Report {
  id: string;
  kind: Kind;
  sport: string;
  name: string;
  occurredAt: string;
  notes?: string;
  surface?: string;
  status?: string;
  metrics?: Metric[];
  crowds?: Crowds;
  segments?: RoutePoint[][];
  point?: Point;
}
export type Summary = Omit<Report, "segments"> & { routePointCount: number; mapSegments?: Point[][] };
export interface Row {
  payload: Report;
  recorded_at: Date;
}
export interface SummaryRow {
  summary: Summary;
  recorded_at: Date;
}

export class SportsReportError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function fields(input: unknown, allowed: readonly string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((k) => !allowed.includes(k)))
    throw new SportsReportError("Unexpected or malformed report fields.");
  return input as Record<string, unknown>;
}
export function sportsReportId(id: unknown) {
  if (typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))
    throw new SportsReportError("Invalid report ID.");
  return id;
}
function clean(value: unknown, limit: number, label: string, optional = false, multi = false) {
  if (optional && value === undefined) return "";
  if (
    typeof value !== "string" ||
    value.length > limit ||
    (multi ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u : /[\u0000-\u001f\u007f]/u).test(value) ||
    (!optional && !value.trim())
  )
    throw new SportsReportError(`${label} must be ${limit} characters or fewer.`);
  return value.trim();
}
function instant(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 40 ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) ||
    !validDay(value.slice(0, 10)) ||
    value.slice(0, 4) < "1900" ||
    !Number.isFinite(Date.parse(value))
  )
    throw new SportsReportError("Use a valid date and time with a time zone.");
  return new Date(value).toISOString();
}
function number(value: unknown, min: number, max: number, label: string) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new SportsReportError(`Invalid ${label}.`);
  return value === 0 ? 0 : value;
}
function pointOf(raw: unknown, route = false): RoutePoint {
  const v = fields(raw, route ? ["latitude", "longitude", "elevationM", "time"] : ["latitude", "longitude"]);
  return {
    latitude: number(v.latitude, -90, 90, "latitude"),
    longitude: number(v.longitude, -180, 180, "longitude"),
    ...(v.elevationM === undefined ? {} : { elevationM: number(v.elevationM, -12000, 30000, "elevation") }),
    ...(v.time === undefined ? {} : { time: instant(v.time) }),
  };
}
function kindOf(kind: unknown): Kind {
  if (kind !== "condition" && kind !== "grooming") throw new SportsReportError("Choose condition or grooming.");
  return kind;
}
function parseCrowds(input: unknown): Crowds {
  if (input === undefined) return {};
  const { trail, parking } = fields(input, ["trail", "parking"]);
  const result: Crowds = {};
  if (trail !== undefined) {
    const value = trailCrowds.find((item) => item === trail);
    if (!value) throw new SportsReportError("Choose a valid trail crowd level.");
    result.trail = value;
  }
  if (parking !== undefined) {
    const value = parkingCrowds.find((item) => item === parking);
    if (!value) throw new SportsReportError("Choose a valid parking crowd level.");
    result.parking = value;
  }
  return result;
}
export function parseSportsReport(raw: unknown): Report {
  const v = fields(raw, [
    "id",
    "kind",
    "sport",
    "name",
    "occurredAt",
    "notes",
    "surface",
    "status",
    "metrics",
    "segments",
    "point",
    "crowds",
  ]);
  const id = sportsReportId(v.id),
    kind = kindOf(v.kind),
    occurredAt = instant(v.occurredAt);
  const sport = clean(v.sport, 60, "Sport").toLowerCase(),
    name = clean(v.name, 120, "Trail or activity name");
  const notes = clean(v.notes, 3000, "Notes", true, true),
    surface = clean(v.surface, 80, "Surface", true),
    status = clean(v.status, 80, "Status", true);
  const point = v.point === undefined ? undefined : pointOf(v.point);
  let count = 0;
  const segments: RoutePoint[][] = [];
  if (v.segments !== undefined) {
    if (!Array.isArray(v.segments) || v.segments.length > 128) throw new SportsReportError("Use up to 128 route segments.");
    for (const segment of v.segments) {
      if (!Array.isArray(segment) || segment.length < 1 || (count += segment.length) > 5000)
        throw new SportsReportError("A route can contain up to 5,000 points across nonempty segments.");
      segments.push(Array.from(segment, (p) => pointOf(p, true)));
    }
  }
  if (kind === "grooming" && !count && !point) throw new SportsReportError("Place a pin or import a route for grooming.");
  const metrics: Metric[] = [];
  const seen = new Set<string>();
  if (v.metrics !== undefined) {
    if (!Array.isArray(v.metrics) || v.metrics.length > 32) throw new SportsReportError("Use up to 32 metrics.");
    for (const item of v.metrics) {
      const metric = fields(item, ["name", "unit", "value"]);
      const name = clean(metric.name, 80, "Metric name"),
        unit = clean(metric.unit, 30, "Unit", true);
      const key = JSON.stringify([name.toLowerCase(), unit.toLowerCase()]);
      if (seen.has(key)) throw new SportsReportError("Use each metric and unit once.");
      seen.add(key);
      metrics.push({ name, unit, value: number(metric.value, -1e100, 1e100, "metric value") });
    }
  }
  const crowds = parseCrowds(v.crowds),
    hasCrowds = Boolean(crowds.trail || crowds.parking);
  if (kind === "grooming" && hasCrowds) throw new SportsReportError("Crowd and parking ratings belong on a trail condition report.");
  if (kind === "condition" && !notes && !surface && !status && !count && !metrics.length && !hasCrowds)
    throw new SportsReportError("Add a condition, note, metric, or route.");
  return {
    id,
    kind,
    sport,
    name,
    occurredAt,
    ...(notes ? { notes } : {}),
    ...(surface ? { surface } : {}),
    ...(status ? { status } : {}),
    ...(metrics.length ? { metrics } : {}),
    ...(hasCrowds ? { crowds } : {}),
    ...(segments.length ? { segments } : {}),
    ...(point ? { point } : {}),
  };
}
export function fullSportsReport(row: Row) {
  return {
    ...row.payload,
    recordedAt: row.recorded_at.toISOString(),
    routePointCount: row.payload.segments?.reduce((n, s) => n + s.length, 0) ?? 0,
  };
}
/** Map previews preserve segment boundaries and omit timestamps/elevation. */
function mapSegments(segments: RoutePoint[][]) {
  const result: Point[][] = [];
  let budget = 120;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!;
    if (budget < (segment.length === 1 ? 1 : 2)) break;
    const count = Math.min(segment.length, budget, Math.max(2, Math.floor(budget / (segments.length - i))));
    result.push(
      Array.from({ length: count }, (_, j) => {
        const p = segment[count === 1 ? 0 : Math.round((j * (segment.length - 1)) / (count - 1))]!;
        return { latitude: p.latitude, longitude: p.longitude };
      }),
    );
    budget -= count;
  }
  return result;
}

export function parseSportsQuery(query: unknown) {
  const v = fields(query, ["sport", "kind", "from", "to"]);
  const sport = clean(v.sport, 60, "Sport", true).toLowerCase();
  const kind = v.kind === undefined ? null : kindOf(v.kind);
  const from = v.from === undefined ? null : instant(v.from),
    to = v.to === undefined ? null : instant(v.to);
  if (from && to && from >= to) throw new SportsReportError("The end of the date range must be after its start.");
  return { sport, kind, from, to };
}
export function checkSportsReportTime(report: Report, now = Date.now()) {
  if (Date.parse(report.occurredAt) > now + 60_000) throw new SportsReportError("A report cannot describe a future activity.");
}
export function summarizeSportsReport(report: Report): Summary {
  const { segments, ...rest } = report;
  const first = segments?.[0]?.[0];
  const point = rest.point ?? (first ? { latitude: first.latitude, longitude: first.longitude } : undefined);
  return {
    ...rest,
    ...(point ? { point } : {}),
    ...(segments && report.kind === "grooming" ? { mapSegments: mapSegments(segments) } : {}),
    routePointCount: segments?.reduce((n, segment) => n + segment.length, 0) ?? 0,
  };
}
