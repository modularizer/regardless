export type SourceKind = "published-forecast" | "webcam";
export interface SourceDefinition {
  id: string;
  label: string;
  kind: SourceKind;
  mode: "browser" | "automated";
  policy: "manual" | "review" | "auto";
  origin: string;
  url: string;
  cadenceMinutes?: number;
}
export interface CaptureLocation {
  label: string;
  latitude: number;
  longitude: number;
}
export interface CaptureTask {
  version: 1;
  id: string;
  source: SourceDefinition;
  location: CaptureLocation;
  requestedAt: string;
}
export interface ForecastRow {
  validAt: string;
  temperatureC?: number;
  precipitationProbabilityPct?: number;
  precipitationMm?: number;
  windSpeedKmh?: number;
  condition?: string;
}
export interface DailyForecastRow {
  date: string;
  highC?: number;
  lowC?: number;
  precipitationProbabilityPct?: number;
  windSpeedKmh?: number;
  condition?: string;
}
interface CaptureMetadata {
  version: 1;
  taskId: string;
  sourceId: string;
  location: CaptureLocation;
  observedUrl: string;
  capturedAt: string;
  issuedAt?: string;
}
export type CaptureResult = CaptureMetadata &
  ({ kind: "published-forecast"; rows: ForecastRow[]; daily?: DailyForecastRow[] } | { kind: "webcam"; imageFile: string });

function fail(field: string): never {
  throw new Error(`Invalid capture contract: ${field}`);
}
function record(x: unknown, keys: string[], field: string): Record<string, unknown> {
  if (
    !x ||
    typeof x !== "object" ||
    Array.isArray(x) ||
    (Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null) ||
    Object.keys(x).some((key) => !keys.includes(key))
  )
    return fail(field);
  return x as Record<string, unknown>;
}
function str(x: unknown, field: string, max = 200): string {
  if (typeof x !== "string" || !x.trim() || x.length > max || /[\x00-\x1f\x7f]/.test(x)) return fail(field);
  return x;
}
function id(x: unknown, field: string): string {
  if (typeof x !== "string" || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(x)) return fail(field);
  return x;
}
function num(x: unknown, min: number, max: number, field: string): number {
  if (typeof x !== "number" || !Number.isFinite(x) || x < min || x > max) return fail(field);
  return x === 0 ? 0 : x;
}
function oneOf<T extends string>(x: unknown, values: readonly T[], field: string): T {
  if (typeof x !== "string" || !values.includes(x as T)) return fail(field);
  return x as T;
}
function date(x: unknown, field: string): string {
  if (typeof x !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x)) return fail(field);
  const ms = Date.parse(x);
  if (!Number.isFinite(ms)) return fail(field);
  const actual = new Date(ms).toISOString();
  if (actual.slice(0, 19) !== x.slice(0, 19)) return fail(field);
  return actual;
}
function url(x: unknown, field: string): URL {
  const value = str(x, field, 2048);
  if (!value.startsWith("https://") || /[\\\s#]/.test(value)) return fail(field);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return fail(field);
  }
  if (
    parsed.username ||
    parsed.password ||
    parsed.port ||
    !parsed.hostname.includes(".") ||
    parsed.hostname.endsWith(".") ||
    /^\d+(?:\.\d+){3}$/.test(parsed.hostname) ||
    /(?:^|\.)(?:local|localhost|internal|localdomain|test|invalid)$/.test(parsed.hostname)
  )
    return fail(field);
  return parsed;
}
function source(x: unknown): SourceDefinition {
  const r = record(x, ["id", "label", "kind", "mode", "policy", "origin", "url", "cadenceMinutes"], "source");
  const origin = url(r.origin, "origin");
  if (r.origin !== origin.origin) return fail("canonical origin");
  const target = url(r.url, "url");
  if (target.origin !== origin.origin) return fail("source URL origin");
  const policy = oneOf(r.policy, ["manual", "review", "auto"], "policy");
  const cadenceMinutes = r.cadenceMinutes === undefined ? undefined : num(r.cadenceMinutes, 15, 10080, "cadenceMinutes");
  if (cadenceMinutes !== undefined && (!Number.isInteger(cadenceMinutes) || policy === "manual")) return fail("cadenceMinutes");
  return {
    id: id(r.id, "source id"),
    label: str(r.label, "source label", 100),
    kind: oneOf(r.kind, ["published-forecast", "webcam"], "kind"),
    mode: oneOf(r.mode, ["browser", "automated"], "mode"),
    policy,
    origin: origin.origin,
    url: target.href,
    ...(cadenceMinutes === undefined ? {} : { cadenceMinutes }),
  };
}
export function parseSourceRegistry(input: unknown): SourceDefinition[] {
  if (!Array.isArray(input) || input.length > 100) return fail("source registry");
  const sources = Array.from(input, source);
  if (new Set(sources.map((s) => s.id)).size !== sources.length) return fail("duplicate source id");
  return sources;
}
function location(x: unknown): CaptureLocation {
  const r = record(x, ["label", "latitude", "longitude"], "location");
  return {
    label: str(r.label, "location label"),
    latitude: num(r.latitude, -90, 90, "latitude"),
    longitude: num(r.longitude, -180, 180, "longitude"),
  };
}
export function createCaptureTask(s: SourceDefinition, args: Pick<CaptureTask, "id" | "location" | "requestedAt">): CaptureTask {
  return {
    version: 1,
    id: id(args.id, "task id"),
    source: source(s),
    location: location(args.location),
    requestedAt: date(args.requestedAt, "requestedAt"),
  };
}
export function parseCaptureTask(input: unknown): CaptureTask {
  const r = record(input, ["version", "id", "source", "location", "requestedAt"], "task");
  if (r.version !== 1) return fail("task version");
  return createCaptureTask(source(r.source), {
    id: id(r.id, "task id"),
    location: location(r.location),
    requestedAt: date(r.requestedAt, "requestedAt"),
  });
}
function row(x: unknown): ForecastRow {
  const r = record(x, ["validAt", "temperatureC", "precipitationProbabilityPct", "precipitationMm", "windSpeedKmh", "condition"], "row");
  const result: ForecastRow = { validAt: date(r.validAt, "validAt") };
  const fields = [
    ["temperatureC", -120, 80],
    ["precipitationProbabilityPct", 0, 100],
    ["precipitationMm", 0, 3000],
    ["windSpeedKmh", 0, 600],
  ] as const;
  for (const [field, min, max] of fields) {
    if (r[field] !== undefined) result[field] = num(r[field], min, max, field);
  }
  if (r.condition !== undefined) result.condition = str(r.condition, "condition", 120);
  if (Object.keys(result).length < 2) return fail("empty forecast row");
  return result;
}
function dailyRow(value: unknown, capturedAt: string): DailyForecastRow {
  const r = record(value, ["date", "highC", "lowC", "precipitationProbabilityPct", "windSpeedKmh", "condition"], "daily row");
  if (typeof r.date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(r.date)) return fail("daily date");
  const instant = Date.parse(r.date + "T00:00:00Z");
  const delta = (instant - Date.parse(capturedAt.slice(0, 10) + "T00:00:00Z")) / 86_400_000;
  if (!Number.isFinite(delta) || new Date(instant).toISOString().slice(0, 10) !== r.date || delta < -1 || delta > 17)
    return fail("daily date is not in the capture’s forecast window");
  const result: DailyForecastRow = { date: r.date };
  for (const [field, min, max] of [
    ["highC", -120, 80],
    ["lowC", -120, 80],
    ["precipitationProbabilityPct", 0, 100],
    ["windSpeedKmh", 0, 600],
  ] as const) {
    if (r[field] !== undefined) result[field] = num(r[field], min, max, field);
  }
  if (result.highC !== undefined && result.lowC !== undefined && result.highC < result.lowC) return fail("daily high below low");
  if (r.condition !== undefined) result.condition = str(r.condition, "daily condition", 120);
  if (Object.keys(result).length < 2) return fail("empty daily row");
  return result;
}
export function parseCaptureResult(input: unknown, task: CaptureTask): CaptureResult {
  task = parseCaptureTask(task);
  const isForecast = task.source.kind === "published-forecast";
  const r = record(
    input,
    [
      "version",
      "taskId",
      "sourceId",
      "location",
      "observedUrl",
      "capturedAt",
      "issuedAt",
      "kind",
      ...(isForecast ? ["rows", "daily"] : ["imageFile"]),
    ],
    "result",
  );
  if (r.version !== 1 || r.taskId !== task.id || r.sourceId !== task.source.id || r.kind !== task.source.kind)
    return fail("result task binding");
  const l = location(r.location);
  if (l.latitude !== task.location.latitude || l.longitude !== task.location.longitude || l.label !== task.location.label)
    return fail("result location");
  const page = url(r.observedUrl, "observedUrl");
  if (page.origin !== task.source.origin) return fail("observed URL origin");
  const capturedAt = date(r.capturedAt, "capturedAt");
  const issuedAt = r.issuedAt === undefined ? undefined : date(r.issuedAt, "issuedAt");
  if (capturedAt < task.requestedAt || (issuedAt && issuedAt > capturedAt)) return fail("capture chronology");
  if (Date.parse(capturedAt) - Date.parse(task.requestedAt) > 86_400_000) return fail("capture exceeds task window");
  const meta: CaptureMetadata = {
    version: 1,
    taskId: task.id,
    sourceId: task.source.id,
    location: l,
    observedUrl: page.href,
    capturedAt,
    ...(issuedAt === undefined ? {} : { issuedAt }),
  };
  if (isForecast) {
    if (!Array.isArray(r.rows) || r.rows.length > 500) return fail("forecast rows");
    const daily =
      r.daily === undefined
        ? []
        : Array.isArray(r.daily) && r.daily.length <= 17
          ? Array.from(r.daily, (entry) => dailyRow(entry, capturedAt))
          : fail("daily rows");
    if (!r.rows.length && !daily.length) return fail("empty forecast");
    if (new Set(daily.map((entry) => entry.date)).size !== daily.length) return fail("duplicate daily date");
    daily.sort((a, b) => a.date.localeCompare(b.date));
    const rows = Array.from(r.rows, row).sort((a, b) => a.validAt.localeCompare(b.validAt));
    if (new Set(rows.map((item) => item.validAt)).size !== rows.length) return fail("duplicate validAt");
    return { ...meta, kind: "published-forecast", rows, ...(daily.length ? { daily } : {}) };
  }
  const imageFile = str(r.imageFile, "imageFile", 128);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,115}\.(png|jpe?g)$/i.test(imageFile)) return fail("safe image filename");
  return { ...meta, kind: "webcam", imageFile };
}
