/** Parse a bounded, explicit filter syntax without invoking an interpreter. */
import { shiftDay, validDay, type Metric } from "../weather/model.js";
import { HistoryPlanError, type HistorySourceKind } from "./history-plan.js";

export type ValueOperator = ">" | ">=" | "<" | "<=" | "=" | "!=";
export interface ValueFilter {
  operator: ValueOperator;
  value: number;
}
export interface FormattedHistoryFilters {
  date: string;
  metric: Metric;
  sourceKind: HistorySourceKind;
  startHour?: number;
  endHour?: number;
  values?: ValueFilter[];
}
const names = {
  temperature: "temperature_2m",
  wind: "wind_speed_10m",
  precipitation: "precipitation",
  temperature_2m: "temperature_2m",
  wind_speed_10m: "wind_speed_10m",
} as const;
const aliases: Record<Metric, string> = { temperature_2m: "temperature", wind_speed_10m: "wind", precipitation: "precipitation" };
export const maxHistoryValues = 4;
export const maxHistoryValue = 10000;
const comparison = /^(<=|>=|!=|=|<|>)?[ \t]*([-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d{1,3})?)[ \t]*(°?[cf]|mph|km\/h|mm|in)?$/i;
function reading(value: string, metric: Metric): ValueFilter {
  const fields = comparison.exec(value);
  if (!fields) throw new HistoryPlanError("Use a numeric comparison like value:>=12mph.");
  const operator = (fields[1] ?? "=") as ValueOperator;
  const unit = fields[3]?.toLowerCase().replace("°", "");
  let amount = Number(fields[2]);
  if (!Number.isFinite(amount) || Math.abs(amount) > 1e6) throw new HistoryPlanError("The comparison value is out of range.");
  if (unit) {
    if (metric === "temperature_2m" && (unit === "c" || unit === "f")) {
      if (unit === "f") amount = ((amount - 32) * 5) / 9;
    } else if (metric === "wind_speed_10m" && (unit === "mph" || unit === "km/h")) {
      if (unit === "mph") amount *= 1.609344;
    } else if (metric === "precipitation" && (unit === "in" || unit === "mm")) {
      if (unit === "in") amount *= 25.4;
    } else throw new HistoryPlanError("The comparison unit does not match the measurement.");
  }
  if (Math.abs(amount) > maxHistoryValue) throw new HistoryPlanError("The converted comparison value is out of range.");
  return { operator, value: amount === 0 ? 0 : Number(amount.toPrecision(14)) };
}
function parseHours(input: string): { startHour: number; endHour: number } {
  const match = /^(\d{1,2})(?:\.\.(\d{1,2}))?$/.exec(input);
  const startHour = Number(match?.[1]),
    endHour = Number(match?.[2] ?? match?.[1]);
  if (!Number.isInteger(startHour) || !Number.isInteger(endHour) || startHour < 0 || endHour > 23 || startHour > endHour) {
    throw new HistoryPlanError("Use one local hour or a range like hours:06..11.");
  }
  return { startHour, endHour };
}

export function parseHistoryQuery(question: string, today: string): FormattedHistoryFilters | undefined {
  // Known qualifiers anywhere, or any qualifier starting the query, claim the
  // structured path. Errors never fall through to the optional model.
  const q = question.trim();
  if (!/^(?:-?[a-z_][a-z0-9_-]*):/i.test(q) && !/(?:^|\s)-?(?:date|day|metric|source|hours?|value):/i.test(q)) return undefined;
  if (q.length > 240 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(q))
    throw new HistoryPlanError("Keep formatted queries under 240 characters.");
  const tokens = /-?[A-Za-z_][A-Za-z0-9_-]*:(?:"([^"\r\n]*)"|([^\s"]+))/y;
  const found = new Map<string, string>(),
    values: string[] = [];
  let offset = 0;
  while (offset < q.length) {
    while (offset < q.length && /\s/.test(q[offset] ?? "")) offset++;
    if (offset === q.length) break;
    tokens.lastIndex = offset;
    const match = tokens.exec(q);
    if (!match || (tokens.lastIndex < q.length && !/\s/.test(q[tokens.lastIndex] ?? "")))
      throw new HistoryPlanError("Enter only key:value filters separated by spaces.");
    const rawKey = match[0].slice(0, match[0].indexOf(":")).toLowerCase();
    const value = (match[1] ?? match[2] ?? "").trim().toLowerCase();
    if (!value) throw new HistoryPlanError("Every filter needs a value.");
    const key = rawKey === "day" ? "date" : rawKey === "hour" ? "hours" : rawKey === "-source" ? "source" : rawKey;
    if (!["date", "metric", "source", "hours", "value"].includes(key))
      throw new HistoryPlanError("Unknown filter. Use date, metric, source, hours, or value.");
    if (key === "value") {
      if (values.length === maxHistoryValues) throw new HistoryPlanError("Use up to four value comparisons.");
      values.push(value);
    } else {
      if (found.has(key)) throw new HistoryPlanError("Use each date, metric, source, or hours filter once.");
      if (rawKey === "-source") {
        if (value !== "estimate" && value !== "observed")
          throw new HistoryPlanError("Exclude a specific source type: -source:estimate or -source:observed.");
        found.set(key, value === "estimate" ? "observed" : "estimate");
      } else found.set(key, value);
    }
    offset = tokens.lastIndex;
  }
  if (!found.has("date") || !found.has("metric")) throw new HistoryPlanError("Add a date and metric, like date:yesterday metric:wind.");
  const rawDate = found.get("date") ?? "";
  if (!validDay(today)) throw new HistoryPlanError("Choose a valid local date.");
  const date = rawDate === "yesterday" ? shiftDay(today, -1) : rawDate;
  if (!validDay(date) || date < "2024-01-01" || date >= today)
    throw new HistoryPlanError("Use a completed date from 2024 onward, or date:yesterday.");
  const name = found.get("metric") ?? "";
  if (!Object.hasOwn(names, name)) throw new HistoryPlanError("Use metric:temperature, metric:wind, or metric:precipitation.");
  const metric = names[name as keyof typeof names],
    source = found.get("source") ?? "any";
  if (source !== "observed" && source !== "estimate" && source !== "any")
    throw new HistoryPlanError("Use source:observed, source:estimate, or source:any.");
  const rawHours = found.get("hours");
  return {
    date,
    metric,
    sourceKind: source,
    ...(rawHours ? parseHours(rawHours) : {}),
    ...(values.length ? { values: values.map((value) => reading(value, metric)) } : {}),
  };
}

export function formatHistoryQuery(filters: FormattedHistoryFilters): string {
  const parts = ["date:" + filters.date, "metric:" + aliases[filters.metric], "source:" + filters.sourceKind];
  if (filters.startHour !== undefined || filters.endHour !== undefined) {
    const start = filters.startHour ?? 0,
      end = filters.endHour ?? 23;
    const hour = (h: number) => String(h).padStart(2, "0");
    parts.push(start === end ? "hour:" + hour(start) : "hours:" + hour(start) + ".." + hour(end));
  }
  const unit = filters.metric === "temperature_2m" ? "C" : filters.metric === "wind_speed_10m" ? "km/h" : "mm";
  for (const row of filters.values ?? []) parts.push("value:" + row.operator + String(row.value) + unit);
  return parts.join(" ");
}
