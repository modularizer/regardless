import { parseAskWeb } from "./home-ask-web.js";
import { parseWeatherStatistics } from "./weather-statistics.js";
/** Explicit comparisons for URL searches. No language model or guessing. */
import { forecastDifferenceTail, isWeatherDateSelector, resolveWeatherDate, weatherSearchPagePath } from "./weather-path.js";

const dayMs = 86_400_000;
const maxDays = 64;
export const dailyArchiveDays = 366;
export const archiveStart = "1940-01-01";
const shortDate = (date, delta = 0) => new Date(Date.parse(date + "T00:00:00Z") + delta * dayMs).toISOString().slice(0, 10);
const fields = {
  high: ["High", "high", "temperature"],
  low: ["Low", "low", "temperature"],
  rain: ["Rain", "rainMm", "depth"],
  snow: ["Snowfall", "snowfallCm", "snow"],
  "new-snow": ["New snow on ground", "snowAccumulationMm", "depth"],
  precip: ["Precipitation", "precipitationMm", "depth"],
  wind: ["Wind", "windKmh", "speed"],
  gust: ["Gusts", "gustKmh", "speed"],
};
const units = {
  temperature: { f: "°F", c: "°C" },
  speed: { mph: " mph", kmh: " km/h", mps: " m/s" },
  depth: { in: "″", cm: " cm", mm: " mm" },
  snow: { in: "″", cm: " cm", mm: " mm" },
};
const compareLabel = { gt: ">", gte: "≥", lt: "<", lte: "≤", eq: "=", ne: "≠" };
const conditions = {
  clear: /^(?:clear|sunny)$/i, cloudy: /cloud/i, overcast: /overcast/i, rain: /rain|showers|drizzle/i,
  snow: /snow/i, fog: /fog|mist/i, thunder: /thunder|hail/i, ice: /ice|sleet|freezing/i,
};
const windowLabel = { latest: "Upcoming forecast", past: "Past measurements", archive: "Archived forecasts" };
const fail = message => ({ error: message });

const differencePattern = new RegExp("^/" + forecastDifferenceTail + "/?$", "i");
export function parseForecastDifference(path, today, currentModel) {
  if (typeof path !== "string" || !differencePattern.test(path)) return null;
  const parts = path.toLowerCase().split("/").filter(Boolean);
  const mode = parts.shift();
  const revision = mode === "revisions";
  const lead = /^\d+-days?-out$/.test(parts[0] ?? "") ? Number.parseInt(parts.shift(), 10) : 1;
  const absolute = parts[0] === "absolute";
  if (absolute) parts.shift();
  const [metric, op, raw, unit, ...options] = parts;
  const amount = Number(raw);
  const [name, field, type] = fields[metric];
  if (!Object.hasOwn(units[type], unit)) return fail(name + " uses " + Object.keys(units[type]).join(", ") + ".");
  if (absolute && amount < 0) return fail("An absolute difference can’t be negative.");
  const modelOption = options.find(token => token.startsWith("model-"));
  const model = modelOption?.slice(6) ?? currentModel;
  const estimate = options.includes("estimates");
  if (revision && (estimate || options.includes("measurements"))) return fail("Forecast revisions compare forecasts, not measurements or estimates.");
  const calendar = options.filter(token => !token.startsWith("model-") && !["estimates", "measurements"].includes(token));
  // Reuse date/window validation. Compare Fahrenheit differences without adding 32.
  const virtualToday = revision ? shortDate(today, 1) : today;
  const bounds = parseWeatherSearch("/high/gt/0/c/past" + (calendar.length ? "/" + calendar.join("/") : ""), virtualToday);
  if (!bounds || bounds.error) return bounds ?? fail("Use a valid comparison date range.");
  const floor = model === "jma" ? "2018-01-01" :
    (!model || model === "gfs") && type === "temperature" ? "2021-03-01" : "2024-01-01";
  const from = bounds.rolling ? [floor, bounds.from].sort().at(-1) : bounds.from;
  if (from > bounds.until) return fail("That range ends before the forecast archive starts.");
  const label = (absolute ? "Absolute " : "") + name + " difference " + compareLabel[op] + " " + amount + units[type][unit];
  return { comparison: true, revision, lead, absolute, op, amount, type, metric, field, unit, label,
    from, until: bounds.until, rolling: bounds.rolling, estimate, model, explicitModel: Boolean(modelOption),
    title: revision ? "Forecast revisions" : "Forecast vs. " + (estimate ? "historical estimate" : "measurements") };
}

export function compareForecastDays(spec, forecasts, actuals, timezone = "UTC", seriesSource) {
  const rows = new Map();
  const actualByDate = new Map();
  for (const day of actuals) {
    if (day?.kind !== (spec.estimate ? "estimate" : "station") || !Number.isFinite(day[spec.field] ?? day.recap?.[spec.field])) continue;
    const previous = actualByDate.get(day.date);
    if (!previous || (day.distanceKm ?? Infinity) < (previous.distanceKm ?? Infinity)) actualByDate.set(day.date, day);
  }
  const dayName = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year:"numeric", month:"2-digit", day:"2-digit" });
  const value = reading => reading?.[spec.field] ?? reading?.recap?.[spec.field];
  const localDate = stamp => {
    const p = Object.fromEntries(dayName.formatToParts(new Date(stamp)).map(item => [item.type, item.value]));
    return p.year + "-" + p.month + "-" + p.day;
  };
  for (const { lead, days } of forecasts) {
    if (!Number.isInteger(lead) || lead < 0 || lead > 10) continue;
    for (const day of days ?? []) {
      if (!day?.date) continue;
      if (!rows.has(day.date)) rows.set(day.date, new Map());
      rows.get(day.date).set(lead, day);
    }
  }
  const results = [];
  let compared = 0;
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  for (const [target, byLead] of rows) {
    const pairs = spec.revision
      ? [...byLead].map(([lead, after]) => ({ before: byLead.get(lead + 1), after, beforeLead: lead + 1, afterLead: lead }))
      : [{ before: byLead.get(spec.lead), after: actualByDate.get(target), beforeLead: spec.lead, afterLead: null }];
    for (const pair of pairs) {
      const { before, after, beforeLead, afterLead } = pair;
      const a = value(before), b = value(after);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      if (spec.revision) {
        if ((before.source ?? seriesSource) !== (after.source ?? seriesSource) || Boolean(before.capturedAt) !== Boolean(after.capturedAt)) continue;
        if (Number.isFinite(Date.parse(before.capturedAt)) && Number.isFinite(Date.parse(after.capturedAt)) &&
          Date.parse(before.capturedAt) >= Date.parse(after.capturedAt)) continue;
      }
      const captured = spec.revision && Number.isFinite(Date.parse(after?.capturedAt));
      const date = spec.revision ? (captured ? localDate(after.capturedAt) : shortDate(target, -afterLead)) : target;
      if (date < spec.from || date > spec.until) continue;
      compared++;
      const diff = spec.type === "temperature" ? (b - a) * (spec.unit === "f" ? 1.8 : 1) : inUnits(b - a, spec.type, spec.unit);
      if (!comparison(spec.op, spec.absolute ? Math.abs(diff) : diff, spec.amount)) continue;
      const suffix = units[spec.type][spec.unit];
      results.push({ date, target, captured: Boolean(captured), time: captured ? after.capturedAt : null,
        beforeLead, afterLead, beforeValue: number.format(inUnits(a, spec.type, spec.unit)) + suffix,
        afterValue: number.format(inUnits(b, spec.type, spec.unit)) + suffix,
        difference: (diff > 0 ? "+" : "") + number.format(diff) + suffix,
        source: before.source ?? seriesSource, afterSource: after.source, day: after, delta: diff });
    }
  }
  results.sort((a,b) => b.date.localeCompare(a.date) || (b.time ?? "").localeCompare(a.time ?? "") ||
    Math.abs(b.delta) - Math.abs(a.delta) || a.target.localeCompare(b.target));
  return { results, compared };
}

export function parseWeatherSearch(path, localToday) {
  if (typeof path !== "string" || path.length > 2048 || !weatherSearchPagePath.test(path)) return null;
  const web = parseAskWeb(path);
  if (web) return web;
  if (path.startsWith("/web-search/")) return fail("Use public keywords without private addresses, names, or contact details.");
  const statistics = parseWeatherStatistics(path, localToday);
  if (statistics) return statistics;
  const difference = parseForecastDifference(path, localToday);
  if (difference) return difference;
  const parts = path.toLowerCase().split("/").filter(Boolean);
  if (parts[0] === "search") parts.shift();
  if (parts.length === 0) return { examples: true };
  const startScope = parts.findIndex(token => Object.hasOwn(windowLabel, token));
  const filters = [];
  const steps = [], groups = [[]];
  let current = filters, currentGroups = groups, offset = 0;
  let i = 0;
  while (i < startScope) {
    let name = parts[i++];
    if (name === "followed-by" || name === "next-day" || /^\d+-days?-later$/.test(name)) {
      offset += Number.parseInt(name, 10) || 1;
      const mode = ["estimated", "observed", "prefer-observed"].includes(parts[i]) ? parts[i++] : null;
      current = [];
      currentGroups = [[]];
      steps.push({ offset, mode, filters: current, groups: currentGroups });
      continue;
    }
    if (name === "or") { currentGroups.push([]); name = parts[i++]; }
    else if (name === "and") name = parts[i++];
    if (name === "temp") name = "high";
    const op = parts[i++];
    const operand = parts[i++];
    if (name === "condition") current.push({ name, op, condition: operand, label: (op === "is-not" ? "Not " : "") + operand });
    else {
      const unit = parts[i++], [title, , type] = fields[name], amount = Number(operand);
      if (!Object.hasOwn(units[type], unit))
        return fail(title + " uses " + Object.keys(units[type]).join(", ") + ".");
      if (type !== "temperature" && amount < 0) return fail(title + " can’t use a negative amount.");
      current.push({ name, op, amount, unit, label: title + " " + compareLabel[op] + " " + amount + units[type][unit] });
    }
    currentGroups.at(-1).push(current.at(-1));
  }
  const scope = parts[i++];
  const lead = scope === "archive" ? Number(parts[i++].split("-")[0]) : null;
  if (steps.some(step => step.mode) && scope !== "past") return fail("Choose historical readings or estimates with /past.");
  const extras = new Map();
  while (i < parts.length) {
    const key = parts[i++];
    if (key === "from" || key === "to") {
      let selector = parts[i++];
      if (/^\d+$/.test(selector) || /^[a-z]+$/.test(selector) && /^\d+$/.test(parts[i] ?? "")) {
        selector += "/" + parts[i++] + "/" + parts[i++];
      }
      if (extras.has(key) || !isWeatherDateSelector(selector)) return fail("Use one valid “from” date and one valid “to” date.");
      const date = resolveWeatherDate(selector, localToday);
      if (!date) return fail("That date doesn’t exist.");
      extras.set(key, date);
    } else {
      const type = key.startsWith("model-") ? "model" : key === "estimates" || key === "measurements" ? "source" : "window";
      if (extras.has(type)) return fail("Choose one date window and one historical source.");
      extras.set(type, key);
    }
  }
  if (scope === "past" && extras.has("model")) return fail("Use a forecast model with latest or archived predictions.");
  if (scope !== "past" && extras.has("source")) return fail("Use “estimates” or “measurements” with past weather only.");
  const window = extras.get("window");
  if (window && (extras.has("from") || extras.has("to"))) return fail("Use a relative window or a from/to range, not both.");
  if (scope === "latest" && window) return fail("Use “from” or “to” to narrow the upcoming forecast.");

  const yesterday = shortDate(localToday, -1);
  const naturalEnd = scope === "latest" ? shortDate(localToday, 11) : yesterday;
  let until = extras.get("to") ?? (scope === "archive" && extras.has("from") && extras.get("from") > yesterday
    ? shortDate(localToday, lead) : naturalEnd);
  const windowLength = window && window !== "last-month" ? Number(window.split("-")[1]) : null;
  if (windowLength !== null && (!windowLength || windowLength > maxDays)) return fail("Choose a window of up to 64 days.");
  if (window === "last-month") until = shortDate(localToday.slice(0, 8) + "01", -1);
  const rolling = scope === "past" && !window && !extras.has("from");
  const dailyArchive = usesDailyPrecipitation(scope, filters);
  const batch = dailyArchive ? dailyArchiveDays : 8;
  // A last-occurrence search has no user-specified start. Page back to the archive floor.
  const availableThrough = scope === "archive" ? shortDate(localToday, lead) : naturalEnd;
  const from = rolling ? archiveStart : extras.get("from") ?? (scope === "latest" ? localToday :
    window === "last-month" ? until.slice(0, 8) + "01" : shortDate(until, 1 - (windowLength ?? 30)));
  if (from > until) return fail("The from date must be on or before the to date.");
  if (scope === "past" && until > yesterday) return fail("Past weather searches stop at yesterday.");
  if (scope === "latest" && from < localToday) return fail("Upcoming forecasts start today. Use /past for earlier dates.");
  if (scope === "archive" && until > shortDate(localToday, lead))
    return fail("That forecast wouldn’t have been issued yet.");
  if (from < archiveStart) return fail("The available weather archive starts in 1940.");
  // A sequence can only start where its last step can already be checked.
  if (offset) until = [until, shortDate(availableThrough, -offset)].sort()[0];
  if (from > until) return fail("The linked days don’t fit in the available weather dates.");
  const count = Math.round((Date.parse(until) - Date.parse(from)) / dayMs) + 1;
  if (!rolling && count > (dailyArchive ? 5 * dailyArchiveDays : maxDays))
    return fail(dailyArchive ? "Choose a date range of up to five years." : "Choose a date range of up to 64 days.");
  const estimate = extras.get("source") === "estimates";
  return {
    filters, groups, steps, availableThrough, scope, lead, from, until, count, estimate, measurementsOnly: extras.get("source") === "measurements", rolling, dailyArchive, batch, model: extras.get("model")?.slice(6),
    title: scope === "archive" ? "Forecasts made " + lead + (lead === 1 ? " day ahead" : " days ahead") :
      estimate ? "Historical estimates" : windowLabel[scope],
  };
}

export function precipitationFilters(filters) {
  return filters.filter(filter => ["rain", "precip", "snow"].includes(filter.name));
}

export function usesDailyPrecipitation(scope, filters) {
  return scope === "past" && precipitationFilters(filters).length === filters.length;
}

export function linkedCheckOrder(scope, steps) {
  // Daily precipitation is indexed in yearly station batches; groups with
  // other metrics can need hourly reads or estimates. Test cheaper stages first.
  const cost = step => (usesDailyPrecipitation(scope, step.filters) ? 0 : 2) + (step.mode === "prefer-observed" ? 1 : 0);
  return [...steps].sort((a, b) => cost(a) - cost(b) || a.offset - b.offset);
}

export function searchStepDate(date, step) {
  return shortDate(date, step.offset);
}

export function searchStepLabel(step) {
  return step.offset === 1 ? "Next day" : "Day +" + step.offset;
}

export function filterSummary(groups) {
  return groups.map(group => group.map(filter => filter.label).join(" and ")).join(" or ");
}

export function searchStepSummary(step) {
  const mode = step.mode === "estimated" ? " · estimate" : step.mode === "prefer-observed"
    ? " · readings or labeled estimate" : step.mode === "observed" ? " · measurements" : "";
  return searchStepLabel(step) + ": " + filterSummary(step.groups) + mode;
}

/** A readable copyable date/criteria path and the engine share the same stage matcher. */
export function matchSearchStep(query, step, date, rows) {
  const filters = step.filters;
  const base = { ...query, from: date, until: date, filters, groups: step.groups, dailyArchive: usesDailyPrecipitation(query.scope, filters) };
  const modes = step.mode === "prefer-observed" ? [false, true] :
    [step.mode ? step.mode === "estimated" : query.estimate];
  for (const estimate of modes) {
    const result = filterWeatherDays({ ...base, estimate }, rows);
    if (result.matches.length) return { match: result.matches[0], usable: true };
    if (result.usable) return { match: null, usable: true }; // Measured non-match wins over an estimate.
  }
  return { match: null, usable: false };
}

function inUnits(value, type, unit) {
  if (type === "temperature") return unit === "f" ? value * 9 / 5 + 32 : value;
  if (type === "speed") return unit === "mph" ? value / 1.609344 : unit === "mps" ? value / 3.6 : value;
  const millimeters = type === "snow" ? value * 10 : value;
  return unit === "in" ? millimeters / 25.4 : unit === "cm" ? millimeters / 10 : millimeters;
}
function comparison(op, actual, expected) {
  const d = actual - expected, same = Math.abs(d) < 1e-8;
  return op === "gt" ? d > 0 && !same : op === "gte" ? d > 0 || same :
    op === "lt" ? d < 0 && !same : op === "lte" ? d < 0 || same :
    op === "eq" ? same : !same;
}
export function filterWeatherDays(query, rows) {
  let usable = 0;
  const matches = [];
  const seen = new Set(), matched = new Set(), compared = new Set();
  const nearby = query.scope === "past" && !query.estimate && precipitationFilters(query.filters).length > 0;
  const candidates = nearby ? [...rows].sort((a, b) =>
    Number(a?.reportKind === "storm") - Number(b?.reportKind === "storm") ||
    (a?.distanceKm ?? Infinity) - (b?.distanceKm ?? Infinity) ||
    String(a?.source ?? "").localeCompare(String(b?.source ?? ""))) : rows;
  for (const day of candidates) {
    if (!day?.date || day.date < query.from || day.date > query.until || (nearby ? matched.has(day.date) : seen.has(day.date))) continue;
    if (query.scope === "past" && day.kind !== (query.estimate ? "estimate" : "station")) continue;
    if (!nearby) seen.add(day.date);
    const readValue = (filter) => {
      if (filter.name === "condition") {
        if (filter.condition === "clear" && Object.hasOwn(day, "daytimeClear") && !query.estimate)
          return day.daytimeClear;
        const code = day.recap?.condition ?? day.condition;
        if (filter.condition === "fog" && day.denseFog) return true;
        if (!code || query.scope === "past" && !query.estimate && day.conditionEstimated) return null;
        return conditions[filter.condition].test(code);
      }
      const [, field, type] = fields[filter.name];
      const value = day[field] ?? day.recap?.[field];
      return Number.isFinite(value) ? inUnits(value, type, filter.unit) : null;
    };
    let winning, unknown = false;
    // Evaluate each AND group in order, reading another metric only if it can
    // change the result. An OR never needs work after a group passes.
    for (const group of query.groups ?? [query.filters]) {
      const values = [];
      let missing = false, rejected = false;
      for (const filter of group) {
        const value = readValue(filter);
        values.push(value);
        if (value === null) { missing = true; continue; }
        const yes = filter.name === "condition" ? value === (filter.op === "is") : comparison(filter.op, value, filter.amount);
        if (!yes) { rejected = true; break; }
      }
      if (rejected) continue;
      if (missing) { unknown = true; continue; }
      winning = { group, values };
      break;
    }
    if (day.reportKind !== "storm" && (winning || !unknown)) {
      if (!compared.has(day.date)) usable++;
      compared.add(day.date);
    }
    if (!winning) continue;
    matched.add(day.date);
    matches.push({
      day,
      values: winning.group.flatMap((filter, i, group) => {
        if (group.findIndex(item => item.name === filter.name) !== i) return [];
        return [filter.name === "condition"
          ? (filter.condition === "clear" && day.daytimeClear === true ? "Sunny" : (day.recap?.condition ?? day.condition ?? "Fog"))
          : new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(winning.values[i]) + units[fields[filter.name][2]][filter.unit]];
      }),
    });
  }
  matches.sort((a,b) => query.scope === "latest" ? a.day.date.localeCompare(b.day.date) : b.day.date.localeCompare(a.day.date));
  return { matches, usable };
}

export function searchBlocks(from, until, blockSize = 8) {
  const result = [];
  for (let end = until; end >= from; end = shortDate(end, -blockSize)) {
    const count = Math.min(blockSize, 1 + Math.round((Date.parse(end) - Date.parse(from)) / dayMs));
    result.push({ end, count });
  }
  return result;
}

/** Fixed archive buckets allow overlapping comparison requests to reuse the same provider receipts. */
export function forecastComparisonBlocks(from, until, today, size = 56) {
  const result = [];
  const first = Math.floor(Date.parse(from) / dayMs);
  const newest = Math.floor(Date.parse(until) / dayMs);
  const complete = Math.floor(Date.parse(today) / dayMs) - 1;
  const minimum = Date.parse(archiveStart) / dayMs;
  for (let bucket = Math.floor(newest / size); bucket * size + size - 1 >= first; bucket--) {
    const start = Math.max(minimum, bucket * size);
    const natural = bucket * size + size - 1;
    const end = natural <= complete ? natural : Math.min(natural, newest);
    if (start <= end) result.push({ end:new Date(end * dayMs).toISOString().slice(0,10), count:end-start+1 });
  }
  return result;
}

/** Match the station archive's calendar-year cache without crossing year boundaries. */
export function annualSearchBlocks(from, until) {
  const result = [];
  for (let end = until; end >= from;) {
    const yearStart = end.slice(0, 4) + "-01-01";
    const start = from > yearStart ? from : yearStart;
    result.push({ end, count: Math.round((Date.parse(end) - Date.parse(start)) / dayMs) + 1 });
    end = shortDate(start, -1);
  }
  return result;
}
