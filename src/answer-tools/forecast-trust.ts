// Keep this evaluator shared between live requests and historical replay.
export type Metric = "temperature" | "apparentTemperature";
export type Season = "DJF" | "MAM" | "JJA" | "SON";
export interface Bounds {
  min?: number;
  max?: number;
}
export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { metric: Metric }
  | { leadDays: Bounds }
  | { months: number[] }
  | { season: Season }
  | { consensusC: Bounds };
export interface TrustRule {
  id: string;
  source: string;
  weight: number;
  when?: Condition;
}
export interface SourceForecast {
  id: string;
  value: number | null;
}
export interface BlendContext {
  metric: Metric;
  leadDays: number;
  month?: number;
}
export interface ForecastBlend {
  mean: number | null;
  disagreement: { min: number; max: number; range: number; weightedStdDev: number } | null;
  sources: { id: string; value: number; weight: number; share: number; ruleId: string | null; condition: Condition | null }[];
  consensusC: number | null;
}

const MAX_RULES = 64;
const MAX_NODES = 256;
const MAX_DEPTH = 6;
const MAX_GROUP = 12;
const MAX_SOURCES = 64;
const MIN_TEMP = -120;
const MAX_TEMP = 100;
const MAX_LEAD = 90;

function fail(message: string): never {
  throw new RangeError(`Forecast trust: ${message}`);
}

function finiteIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function id(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value);
}

function metric(value: unknown): value is Metric {
  return value === "temperature" || value === "apparentTemperature";
}

function month(value: unknown): value is number {
  return finiteIn(value, 1, 12) && Number.isInteger(value);
}

function season(value: unknown): value is Season {
  return value === "DJF" || value === "MAM" || value === "JJA" || value === "SON";
}

// Read only own data properties. JSON payloads cannot carry getters, symbols, or custom prototypes.
function record(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  ) {
    return fail("expected a plain record");
  }
  const fields: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowed.includes(key)) fail("unrecognized field");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) fail("expected data properties");
    fields[key] = descriptor.value;
  }
  return fields;
}

function bounds(value: unknown, floor: number, ceiling: number): Bounds {
  const fields = record(value, ["min", "max"]);
  const { min, max } = fields;
  if (!Object.keys(fields).length) fail("expected at least one interval bound");
  if (Object.hasOwn(fields, "min") && !finiteIn(min, floor, ceiling)) fail("invalid minimum bound");
  if (Object.hasOwn(fields, "max") && !finiteIn(max, floor, ceiling)) fail("invalid maximum bound");
  if (typeof min === "number" && typeof max === "number" && min > max) fail("minimum exceeds maximum");
  return { ...(typeof min === "number" ? { min } : {}), ...(typeof max === "number" ? { max } : {}) };
}

function list(value: unknown, max: number, min = 1): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail(`expected list of ${min}–${max} entries`);
  return Array.from({ length: value.length }, (_, i) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !("value" in descriptor)) fail("expected list entries to be own data properties");
    return descriptor.value as unknown;
  });
}

export function parseTrustRules(input: unknown): TrustRule[] {
  let nodes = 0;
  function condition(value: unknown, depth: number): Condition {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) fail("conditions exceed the complexity limit");
    const fields = record(value, ["all", "any", "metric", "leadDays", "months", "season", "consensusC"]);
    if (Object.keys(fields).length !== 1) fail("each condition must have exactly one operator");
    if (Object.hasOwn(fields, "all")) return { all: list(fields.all, MAX_GROUP).map((child) => condition(child, depth + 1)) };
    if (Object.hasOwn(fields, "any")) return { any: list(fields.any, MAX_GROUP).map((child) => condition(child, depth + 1)) };
    if (metric(fields.metric)) return { metric: fields.metric };
    if (Object.hasOwn(fields, "leadDays")) return { leadDays: bounds(fields.leadDays, 0, MAX_LEAD) };
    if (Object.hasOwn(fields, "months")) {
      const months = list(fields.months, 12).map((value) => (month(value) ? value : fail("month must be 1–12")));
      if (months.length !== new Set(months).size) fail("duplicate month");
      return { months };
    }
    if (season(fields.season)) return { season: fields.season };
    if (Object.hasOwn(fields, "consensusC")) return { consensusC: bounds(fields.consensusC, MIN_TEMP, MAX_TEMP) };
    return fail("invalid condition");
  }

  const seen = new Set<string>();
  return list(input, MAX_RULES, 0).map((value) => {
    const fields = record(value, ["id", "source", "weight", "when"]);
    const { id: ruleId, source, weight } = fields;
    if (!id(ruleId) || !id(source) || !finiteIn(weight, 0, 100) || (weight > 0 && weight < 0.001)) {
      return fail("expected rule ID, source ID, and a weight of 0 or 0.001–100");
    }
    if (seen.has(ruleId)) fail("duplicate rule ID");
    seen.add(ruleId);
    return { id: ruleId, source, weight, ...(Object.hasOwn(fields, "when") ? { when: condition(fields.when, 1) } : {}) };
  });
}

function contains(value: number, { min, max }: Bounds): boolean {
  return (min === undefined || value >= min) && (max === undefined || value <= max);
}

function matches(condition: Condition, context: BlendContext, consensusC: number | null): boolean {
  if ("all" in condition) return condition.all.every((child) => matches(child, context, consensusC));
  if ("any" in condition) return condition.any.some((child) => matches(child, context, consensusC));
  if ("metric" in condition) return condition.metric === context.metric;
  if ("leadDays" in condition) return contains(context.leadDays, condition.leadDays);
  if ("consensusC" in condition) return consensusC !== null && contains(consensusC, condition.consensusC);
  if (!month(context.month)) return false;
  if ("months" in condition) return condition.months.includes(context.month);
  if ("season" in condition) {
    const seasons = ["DJF", "MAM", "JJA", "SON"];
    return seasons[Math.floor((context.month % 12) / 3)] === condition.season;
  }
  return false;
}

/**
 * Inputs must refer to the same location, target time, and common lead cutoff.
 * Temperatures are °C. Raw consensus is calculated before rule exclusions with
 * at least two valid sources. It is a routing feature, not a confidence score.
 */
export function blendForecasts(sources: readonly SourceForecast[], context: BlendContext, rules: readonly TrustRule[] = []): ForecastBlend {
  if (!metric(context.metric) || !finiteIn(context.leadDays, 0, MAX_LEAD) || (context.month !== undefined && !month(context.month))) {
    fail("invalid metric, local month, or lead time");
  }
  if (sources.length > MAX_SOURCES) fail("too many sources");
  const checkedRules = parseTrustRules(rules);
  const seen = new Set<string>();
  const valid: { id: string; value: number }[] = [];
  for (const source of sources) {
    if (!id(source.id) || seen.has(source.id)) fail("invalid or duplicate source ID");
    seen.add(source.id);
    if (finiteIn(source.value, MIN_TEMP, MAX_TEMP)) valid.push({ id: source.id, value: source.value });
  }
  const consensusC = valid.length >= 2 ? valid.reduce((sum, source) => sum + source.value, 0) / valid.length : null;
  const resultSources = valid.map((source) => {
    const rule = checkedRules.find((rule) => rule.source === source.id && (!rule.when || matches(rule.when, context, consensusC)));
    return { ...source, weight: rule?.weight ?? 1, share: 0, ruleId: rule?.id ?? null, condition: rule?.when ?? null };
  });
  const total = resultSources.reduce((sum, source) => sum + source.weight, 0);
  if (total === 0) return { mean: null, disagreement: null, sources: resultSources, consensusC };
  for (const source of resultSources) source.share = source.weight / total;
  const mean = resultSources.reduce((sum, source) => sum + source.value * source.share, 0);
  const included = resultSources.filter((source) => source.weight > 0);
  let disagreement: ForecastBlend["disagreement"] = null;
  if (included.length >= 2) {
    const min = Math.min(...included.map((source) => source.value));
    const max = Math.max(...included.map((source) => source.value));
    const weightedStdDev = Math.sqrt(included.reduce((sum, source) => sum + source.share * (source.value - mean) ** 2, 0));
    disagreement = { min, max, range: max - min, weightedStdDev };
  }
  return { mean, disagreement, sources: resultSources, consensusC };
}
