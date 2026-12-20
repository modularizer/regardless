/** Deterministic retrieval after a spoken/typed query is resolved into explicit filters. */
import { dateInZone, metrics, shiftDay, units, validDay, type Metric, type Series } from "../weather/model.js";
import { era5 } from "../weather/providers.js";
import { nearbyStationSeries } from "../weather/nearby-station-series.js";
import { formatHistoryQuery, maxHistoryValue, maxHistoryValues, parseHistoryQuery, type ValueFilter } from "./history-query.js";
import { HistoryPlanError, planHistorySearch } from "./history-plan.js";

const operators = [">", ">=", "<", "<=", "=", "!="] as const;
type Comparison = ValueFilter;
type Filters = {
  date: string;
  metric: Metric;
  sourceKind: "observed" | "estimate" | "any";
  startHour?: number;
  endHour?: number;
  values?: Comparison[];
};
function compareValue(value: number, test: Comparison) {
  if (test.operator === ">") return value > test.value;
  if (test.operator === ">=") return value >= test.value;
  if (test.operator === "<") return value < test.value;
  if (test.operator === "<=") return value <= test.value;
  if (test.operator === "=") return Math.abs(value - test.value) < 1e-8;
  return Math.abs(value - test.value) >= 1e-8;
}
const earliest = "2024-01-01";
function object(value: unknown, allowed: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((k) => !allowed.includes(k)))
    throw new HistoryPlanError("Unexpected weather search fields.");
  return value as Record<string, unknown>;
}
export function parseHistoryFilters(input: unknown, today: string): Filters {
  const {
    date,
    metric,
    sourceKind = "any",
    startHour,
    endHour,
    values,
  } = object(input, ["date", "metric", "sourceKind", "startHour", "endHour", "values"]);
  if (typeof date !== "string" || !validDay(date) || date < earliest || date >= today)
    throw new HistoryPlanError("Choose a single completed date from 2024 onward.");
  if (typeof metric !== "string" || !metrics.includes(metric as Metric))
    throw new HistoryPlanError("Choose temperature, precipitation amount, or wind speed.");
  if (sourceKind !== "observed" && sourceKind !== "estimate" && sourceKind !== "any")
    throw new HistoryPlanError("Choose measurements, estimates, or both.");
  const hours = (value: unknown) => {
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 23)
      throw new HistoryPlanError("Choose hours between 00:00 and 23:00.");
    return value;
  };
  const start = hours(startHour),
    end = hours(endHour);
  if ((start ?? 0) > (end ?? 23)) throw new HistoryPlanError("Choose a time window within one calendar day.");
  if (values !== undefined && (!Array.isArray(values) || values.length > maxHistoryValues))
    throw new HistoryPlanError("Use up to four value comparisons.");
  const checks: Comparison[] = (Array.isArray(values) ? values : []).map((item) => {
    const { operator, value } = object(item, ["operator", "value"]);
    if (
      typeof operator !== "string" ||
      !operators.includes(operator as Comparison["operator"]) ||
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      Math.abs(value) > maxHistoryValue
    ) {
      throw new HistoryPlanError("Use a comparison operator and a finite value.");
    }
    return { operator: operator as Comparison["operator"], value };
  });
  return {
    date,
    metric: metric as Metric,
    sourceKind,
    ...(start === undefined ? {} : { startHour: start }),
    ...(end === undefined ? {} : { endHour: end }),
    ...(checks.length ? { values: checks } : {}),
  };
}
const sources = { measured: nearbyStationSeries, estimate: era5 };
export async function historicalAnswer(input: unknown, deps = { sources, plan: planHistorySearch }, now = new Date()) {
  const p = object(input, ["question", "latitude", "longitude", "timezone", "allowCloud", "filters"]);
  const { latitude, longitude, timezone, question } = p;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    typeof timezone !== "string" ||
    timezone.length > 64
  )
    throw new HistoryPlanError("Choose a valid location and time zone.");
  if (
    typeof question !== "string" ||
    question.length > 240 ||
    /[\x00-\x1f]/.test(question) ||
    (!question.trim() && p.filters === undefined)
  )
    throw new HistoryPlanError("Enter a short question about past weather.");
  if (p.allowCloud !== undefined && typeof p.allowCloud !== "boolean")
    throw new HistoryPlanError("Confirm model interpretation explicitly.");
  let today: string, localHour: Intl.DateTimeFormat;
  try {
    today = dateInZone(now, timezone);
    localHour = new Intl.DateTimeFormat("en", { timeZone: timezone, hourCycle: "h23", hour: "2-digit" });
  } catch {
    throw new HistoryPlanError("Choose a valid time zone.");
  }
  let filters: Filters, parser: "local" | "model" | "manual" | "structured";
  if (p.filters !== undefined) {
    filters = parseHistoryFilters(p.filters, today);
    parser = "manual";
  } else {
    const direct = parseHistoryQuery(question, today);
    if (direct) {
      filters = parseHistoryFilters(direct, today);
      parser = "structured";
    } else {
      const plan = await deps.plan({ question, today, allowCloud: p.allowCloud === true });
      if (plan.kind === "clarify") return { status: "clarify" as const, parser: plan.parser, notice: plan.message };
      const { kind: _kind, parser: used, ...plannedFilters } = plan;
      filters = parseHistoryFilters(plannedFilters, today);
      parser = used;
    }
  }
  const q = { latitude, longitude, timezone, date: filters.date, metric: filters.metric };
  const jobs: Array<Promise<Series | null>> = [];
  const mayEstimate = filters.date <= shiftDay(today, -6);
  if (filters.sourceKind !== "estimate") jobs.push(deps.sources.measured(q, now));
  if (filters.sourceKind !== "observed" && mayEstimate) jobs.push(deps.sources.estimate(q));
  const settled = await Promise.allSettled(jobs);
  let availableBeforeThresholds = 0;
  const series = settled.flatMap((result) => {
    if (result.status !== "fulfilled" || !result.value) return [];
    const { id, label, kind, provider, points } = result.value;
    if (kind !== "station" && kind !== "reanalysis") return [];
    if ((filters.sourceKind === "observed" && kind !== "station") || (filters.sourceKind === "estimate" && kind !== "reanalysis"))
      return [];
    const matches = points
      .filter((point) => {
        if (
          point.value === null ||
          !Number.isFinite(point.value) ||
          !Number.isFinite(Date.parse(point.time)) ||
          dateInZone(point.time, timezone) !== filters.date
        )
          return false;
        const hour = Number(localHour.format(new Date(point.time)));
        if (hour < (filters.startHour ?? 0) || hour > (filters.endHour ?? 23)) return false;
        availableBeforeThresholds++;
        return filters.values?.every((test) => compareValue(point.value!, test)) ?? true;
      })
      .slice(0, 100)
      .map(({ time, value }) => ({ time, value }));
    return matches.length ? [{ id, label, kind, retrievalSource: provider, points: matches }] : [];
  });
  const issues = settled.filter((r) => r.status === "rejected").length;
  let notice = "";
  if (!series.length) {
    if (availableBeforeThresholds && filters.values?.length)
      notice = "Records were available, but none met all of those value comparisons.";
    else if (issues) notice = "A weather source could not be reached. No readings can be verified for these filters.";
    else if (filters.sourceKind === "observed")
      notice = "No nearby station readings were found for these filters. No estimate was substituted.";
    else if (!mayEstimate && filters.sourceKind === "estimate")
      notice = "ERA5 estimates usually arrive several days later. Try an earlier day or look for station readings.";
    else notice = "No weather records matched these filters.";
  } else if (issues) notice = "One weather source was unavailable; the chart shows only the records that were returned.";
  else if (!series.some((s) => s.kind === "station")) notice = "Only a reanalysis estimate was available. It is not a station measurement.";
  return {
    status: series.length ? ("found" as const) : ("missing" as const),
    parser,
    date: filters.date,
    metric: filters.metric,
    unit: units[filters.metric],
    filters,
    formattedQuery: formatHistoryQuery(filters),
    series,
    notice,
  };
}

