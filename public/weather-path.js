import { askWebTail } from "./home-ask-web.js";
import { weatherStatisticsPathTail } from "./weather-statistics.js";
/** Date selectors and weather-view links shared by the browser and the page router. */
const dateISO = String.raw`\d{4}-\d{1,2}-\d{1,2}`;
const year = String.raw`(?:\d{4}|\d{1,2})`;
const dateNumeric = String.raw`(?:\d{1,2}/\d{1,2}/${year}|\d{4}/\d{1,2}/\d{1,2}|\d{1,2}-\d{1,2}-${year})`;
const months = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const weekdays = "sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?";
const unit = "(?:days?|weeks?|months?|years?|d|w|mo|m|y)";
const dateNamed = String.raw`(?:(?:${months})[-/]\d{1,2}(?:st|nd|rd|th)?[-/]${year}|\d{1,2}(?:st|nd|rd|th)?-(?:${months})-${year})`;
const duration = String.raw`(?:\d{1,4}-?${unit}){1,5}`;
const dateRelative = String.raw`(?:today|tonight|now|yesterday|tomorrow|day-before-yesterday|day-after-tomorrow|(?:next|last|this)-(?:week|month|year|${weekdays})|(?:${weekdays})|(?:in-)?[+-]?${duration}(?:-ago|-back|-from-now|-later)?)`;
const selector = String.raw`(?:${dateISO}|${dateNumeric}|${dateNamed}|${dateRelative})`;
const option = String.raw`(?:actual|latest|1-day-out|(?:[2-9]|10)-days-out|year-\d{4}|at-\d{4}-\d{2}-\d{2}t\d{2}-\d{2}-\d{2}z|from-\d{4}-\d{2}-\d{2}|fields|cells|art|single-row|forecast-history|past-years|all-years|years-(?:none|\d{4}(?:-\d{4}){0,11})|(?:1|3|6|12)-hour|(?:3|5|7|10)-day-history|scene-(?:valley|ocean|desert|plains|farmland)|model-(?:gfs|ecmwf|icon|gem|jma|ukmo|blend|weather-gov|site-[a-z0-9][a-z0-9_-]{0,79})|readings-(?:station|era5))`;
export const weatherPathTail = String.raw`/(?:weather/)?${selector}(?:/${option}){0,11}/?$`;
export const weatherPagePath = new RegExp("^" + weatherPathTail, "i");
const knotPathTail = String.raw`/knots(?:/[a-z0-9]+(?:-[a-z0-9]+)*(?:/[1-9]\d?)?)?/?$`;
const searchMetric = "(?:high|low|temp|rain|snow|new-snow|precip|wind|gust)";
const searchUnit = "(?:f|c|in|mm|cm|mph|kmh|mps)";
const searchComparison = String.raw`(?:${searchMetric}/(?:gt|gte|lt|lte|eq|ne)/-?\d{1,5}(?:\.\d{1,4})?/${searchUnit}|condition/(?:is|is-not)/(?:clear|cloudy|overcast|rain|snow|fog|thunder|ice))`;
const searchScope = "(?:latest|past|archive/(?:1-day-out|(?:[2-9]|10)-days-out))";
const askModel = "(?:gfs|ecmwf|icon|gem|jma|ukmo|blend|weather-gov|site-[a-z0-9][a-z0-9_-]{0,79})";
const searchOption = String.raw`(?:(?:from|to)/${selector}|last-month|last-\d{1,2}-days|estimates|measurements|model-${askModel})`;
const searchDay = String.raw`${searchComparison}(?:/(?:(?:and|or)/)?${searchComparison})*`;
const searchLater = String.raw`(?:followed-by|next-day|(?:[1-9]|[12]\d|30)-days?-later)`;
const searchSequence = String.raw`(?:/${searchLater}(?:/(?:estimated|observed|prefer-observed))?/${searchDay})*`;
const deltaField = "(?:high|low|rain|snow|precip|wind|gust)";
const deltaComparison = String.raw`${deltaField}/(?:gt|gte|lt|lte|eq|ne)/-?\d{1,5}(?:\.\d{1,4})?/${searchUnit}`;
export const forecastDifferenceTail = String.raw`(?:revisions|forecast-error(?:/(?:1-day-out|(?:[2-9]|10)-days-out))?)(?:/absolute)?/${deltaComparison}(?:/${searchOption}){0,4}`;
const ordinaryWeatherSearchTail = String.raw`/(?:last-snow|search|${forecastDifferenceTail}|(?:search/)?${searchDay}${searchSequence}/${searchScope}(?:/${searchOption}){0,4})/?$`;
export const weatherSearchPathTail = "(?:" + ordinaryWeatherSearchTail + "|" + weatherStatisticsPathTail + "|" + askWebTail + ")";
export const weatherSearchPagePath = new RegExp("^" + weatherSearchPathTail, "i");
const askMetric = "(?:temperature|rain|snow|wind)";
const askCardShape = String.raw`/(?:weather/)?(${selector})(?:/(1-day-out|(?:[2-9]|10)-days-out))?/(day-overview|hourly)(?:/(${askMetric}))?(?:/(actual|latest))?(?:/model-(${askModel}))?/?$`;
const askCardPattern = new RegExp("^" + askCardShape, "i");
const skyCardShape = String.raw`/(?:weather/)?(${selector})/(sunrise|sunset|first-light|last-light|moonrise|moonset|night-sky)/?$`;
const marineCardShape = String.raw`/(?:weather/)?(${selector})/waves/?$`;
const marineCardPattern = new RegExp("^"+marineCardShape,"i");
const skyCardPattern = new RegExp("^"+skyCardShape,"i");
const bareWeatherPath = "(?:" + weatherPathTail + "|" + weatherSearchPathTail + "|" + askCardShape + "|" + skyCardShape + "|" + marineCardShape + ")";
const bareWeatherPattern = new RegExp("^" + bareWeatherPath, "i");
const placeSlug = String.raw`(?:[a-z0-9.'~-]|%[a-f0-9]{2}){1,100}`;
const degree = String.raw`[+-]?\d{1,3}(?:\.\d{1,8})?`;
const locationPath = String.raw`/(?:here|at/${degree}/${degree}|(?:in|address)/${placeSlug}(?:/${placeSlug}){0,2})`;
export const appPathTail = "(?:" + locationPath + "(?:" + bareWeatherPath + "|/?$)|" + bareWeatherPath + "|" + knotPathTail + ")";
export function askLocationPrefix(location) {
  if (typeof location !== "string" || !location.trim() || location.length > 120) return null;
  const segments = location.split(",").map(part => part.trim());
  if (!segments.length || segments.length > 3 ||
    segments.some(part => !/^[\p{L}\p{M}][\p{L}\p{M}\d.' # -]{0,79}$/u.test(part))) return null;
  return "/in/" + segments.map(part => encodeURIComponent(part.toLowerCase().replace(/\s+/g, "-"))).join("/");
}

export function parseWeatherLocationPath(path) {
  const parts = path.split("/").filter(Boolean);
  const kind = parts[0]?.toLowerCase();
  const tail = n => "/" + parts.slice(n).join("/");
  if (!["here", "at", "in", "address"].includes(kind)) return { path, kind: "here", prefix: "/here" };
  for (const n of kind === "here" ? [1] : kind === "at" ? [3] : [2, 3, 4]) {
    if (n > parts.length) continue;
    if (parts.length > n && !bareWeatherPattern.test(tail(n)) &&
        !(["here", "at"].includes(kind) && weatherPathQuestion(tail(n)))) continue;
    const prefix = "/" + parts.slice(0, n).join("/");
    if (!new RegExp("^" + locationPath + "$", "i").test(prefix)) continue;
    if (kind === "here") return { kind, path: tail(n), prefix };
    if (kind === "at") {
      const latitude = Number(parts[1]), longitude = Number(parts[2]);
      return { kind, path: tail(n), prefix, latitude, longitude, invalid: Math.abs(latitude) > 90 || Math.abs(longitude) > 180 };
    }
    let names;
    try { names = parts.slice(1, n).map(item => decodeURIComponent(item).replaceAll("-", " ").trim()); }
    catch { return { kind, path: tail(n), prefix, invalid: true }; }
    return { kind, path: tail(n), prefix, names, invalid: names.some(item => !/^[\p{L}\p{M}\d. '#]+$/u.test(item)) };
  }
  return { path, kind, prefix: "/here", invalid: true };
}
export function parseAskCardPath(path) {
  const comparison=parseWeatherPath(path);
  if(comparison?.view.view==="years"){
    const years=comparisonYears(comparison.view.years);
    return {view:"years",date:comparison.date,...(years ? {years:years.join(",")||"none"} : {}),
      ...(comparison.view.from ? {from:comparison.view.from} : {})};
  }
  if (/^\/last-snow\/?$/i.test(path)) return { view: "search", path: "/last-snow" };
  const marine=marineCardPattern.exec(path.toLowerCase());
  if(marine) return {view:"marine",date:marine[1]};
  const sky=skyCardPattern.exec(path.toLowerCase());
  if(sky) return {view:"sky",date:sky[1],event:sky[2]};
  const m = askCardPattern.exec(path.toLowerCase());
  if (!m || m[3] === "day-overview" && m[4] || m[2] && (m[3] !== "day-overview" || m[5])) return null;
  return {
    date: m[1], view: m[2] ? "archive" : m[3] === "hourly" ? "chart" : "day",
    metric: m[4] ?? "all", source: m[5] === "actual" ? "observed" : m[5] === "latest" ? "forecast" : "auto",
    ...(m[2] ? { lead: Number(m[2].split("-")[0]) } : {}), model: m[6],
  };
}

export function formatAskCardPath(card, forecastModel) {
  if(card.view==="sky") return card.date+"/"+card.event;
  if(card.view==="marine") return card.date+"/waves";
  if(card.view==="years")return formatWeatherPath(card.date,{view:"years",years:card.years,from:card.from});
  if (card.view === "search") {
    const path = card.path.replace(/^\/|\/$/g, "");
    if (path === "last-snow" || path.startsWith("web-search/")) return path;
    if (forecastModel && !/\/model-/.test(path) && (path.startsWith("stats/observed-lightning/") || !/\/past(?:\/|$)/.test(path))) return path + "/model-" + forecastModel;
    return path;
  }
  if (!["day", "chart", "archive"].includes(card.view)) return null;
  return [card.date,
    card.view === "archive" && card.lead + (card.lead === 1 ? "-day-out" : "-days-out"),
    card.view === "chart" ? "hourly" : "day-overview",
    card.view === "chart" && card.metric !== "all" && card.metric,
    card.view !== "archive" && (card.source === "observed" ? "actual" : card.source === "forecast" ? "latest" : null),
    forecastModel && card.source !== "observed" && "model-" + forecastModel,
  ].filter(Boolean).join("/");
}
export const appPagePath = new RegExp("^" + appPathTail, "i");
// Document-only fallback; this is not an API or an unrestricted catch-all.
export const unknownWeatherPath = /^\/(?=.{1,360}$)(?:[a-z0-9_+-]|%[0-9a-f]{2})(?:[a-z0-9_+/-]|%[0-9a-f]{2})*\/?$/i;
export function weatherPathQuestion(path) {
  if (!unknownWeatherPath.test(path) || appPagePath.test(path)) return null;
  let value;
  try { value = decodeURIComponent(path); } catch { return null; }
  if (!/^\/[\p{L}\p{M}\d_/+ -]+$/u.test(value) ||
      /(?:^|[\s/_-])(?:tokens?|api|keys?|password|secret|admin|auth|oauth|reset|verify|private|invite)(?:$|[\s/_-])/i.test(value) ||
      /[a-z0-9_]{24,}/i.test(value)) return null;
  return "Interpret this weather URL: " + value;
}
export const weatherDocumentHeaders = headers => /(?:^|,)\s*text\/html(?:[,;]|$)/i.test(headers?.accept ?? "") &&
  (!headers?.["sec-fetch-dest"] || headers["sec-fetch-dest"] === "document");
export function parseKnotPath(path) {
  const m = /^\/knots(?:\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/([1-9]\d?))?)?\/?$/i.exec(path);
  return m ? { knot: m[1]?.toLowerCase() ?? null, step: Number(m[2] ?? 1) } : null;
}
const dayPattern = new RegExp("^" + selector + "$", "i");
export const isWeatherDateSelector = value => typeof value === "string" && dayPattern.test(value);
const dayMilliseconds = 86_400_000;
const monthAbbreviations = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
const weekdayAbbreviations = ["sun","mon","tue","wed","thu","fri","sat"];

function fixedDate(year, month, day, reference) {
  let y = Number(year);
  if (String(year).length <= 2) {
    const referenceYear = Number(reference?.slice(0, 4)) || new Date().getFullYear();
    const through = referenceYear + 1;
    // The unique year with this suffix in [through - 99, through].
    y = through - (through - y) % 100;
  }
  const m = Number(month), d = Number(day);
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const result = new Date(Date.UTC(y, m - 1, d));
  return result.getUTCMonth() === m - 1 ? result.toISOString().slice(0, 10) : null;
}
const iso = date => date instanceof Date && Number.isFinite(date.getTime()) &&
  date.getUTCFullYear() >= 1000 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : null;

function offsetDate(day, count, interval) {
  if (interval === "d" || interval === "w") return iso(new Date(day.getTime() + count * (interval === "w" ? 7 : 1) * dayMilliseconds));
  const amount = count * (interval === "y" ? 12 : 1);
  const next = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + amount, 1));
  const max = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day.getUTCDate(), max));
  return iso(next);
}

/** The reference is the forecast location's calendar day. No browser time-zone or Date.parse guessing. */
export function resolveWeatherDate(input, reference) {
  if (!dayPattern.test(input ?? "")) return null;
  const value = input.toLowerCase();
  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
  if (match) return fixedDate(match[1], match[2], match[3], reference);
  match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{1,2}|\d{4})$/.exec(value);
  if (match) return fixedDate(match[3], match[1], match[2], reference);
  match = /^([a-z]+)[-/](\d{1,2})(?:st|nd|rd|th)?[-/](\d{1,2}|\d{4})$/.exec(value);
  if (match) return fixedDate(match[3], monthAbbreviations.indexOf(match[1].slice(0, 3)) + 1, match[2], reference);
  match = /^(\d{1,2})(?:st|nd|rd|th)?-([a-z]+)-(\d{1,2}|\d{4})$/.exec(value);
  if (match) return fixedDate(match[3], monthAbbreviations.indexOf(match[2].slice(0, 3)) + 1, match[1], reference);
  if (!reference) return null;
  const day = new Date(reference + "T00:00:00Z");
  if (value === "today" || value === "now") return iso(day);
  const offsets = { tonight: 0, "day-before-yesterday": -2, yesterday: -1, tomorrow: 1, "day-after-tomorrow": 2 };
  if (Object.hasOwn(offsets, value)) return offsetDate(day, offsets[value], "d");
  match = /^(?:(last|next|this)-)?([a-z]+)$/.exec(value);
  if (match) {
    const [, direction, name] = match;
    if (["week", "month", "year"].includes(name)) {
      const delta = direction === "last" ? -1 : direction === "next" ? 1 : 0;
      if (name === "week") return offsetDate(day, 7 * delta - (day.getUTCDay() + 6) % 7, "d");
      const start = new Date(Date.UTC(day.getUTCFullYear(), name === "year" ? 0 : day.getUTCMonth(), 1));
      return offsetDate(start, delta, name[0]);
    }
    const weekday = weekdayAbbreviations.indexOf(name.slice(0, 3));
    if (weekday < 0) return null;
    const relative = (weekday - day.getUTCDay() + 7) % 7;
    const count = direction === "last" ? relative - 7 : direction === "next" ? relative || 7 :
      direction === "this" ? (weekday + 6) % 7 - (day.getUTCDay() + 6) % 7 : (relative ? relative - 7 : 0);
    return offsetDate(day, count, "d");
  }
  match = /^(in-)?([+-]?)(.+?)(?:-(ago|back|later|from-now))?$/.exec(value);
  if (!match) return null;
  const [, prefix, sign, units, suffix] = match;
  const future = Boolean(prefix || sign === "+" || suffix === "later" || suffix === "from-now");
  if (future && (sign === "-" || suffix === "ago" || suffix === "back")) return null;
  let months = 0, days = 0;
  for (const [, count, name] of units.matchAll(/(\d+)-?(days?|weeks?|months?|years?|mo|d|w|m|y)/g)) {
    const n = Number(count);
    if (name[0] === "m" || name[0] === "y") months += n * (name[0] === "y" ? 12 : 1);
    else days += n * (name[0] === "w" ? 7 : 1);
  }
  const dir = future ? 1 : -1;
  const shifted = offsetDate(day, dir * months, "m");
  return shifted ? offsetDate(new Date(shifted + "T00:00:00Z"), dir * days, "d") : null;
}

export function comparisonYears(value, before=10_000) {
  if(value==="none")return [];
  if(typeof value!=="string" || !/^\d{4}(?:,\d{4}){0,11}$/.test(value))return null;
  const years=[...new Set(value.split(",").map(Number))];
  return years.every(year=>year>=1940 && year<before) ? years.sort((a,b)=>b-a) : null;
}

export function parseWeatherPath(path) {
  if (!weatherPagePath.test(path)) return null;
  const parts = path.toLowerCase().split("/").filter(Boolean);
  if (parts[0] === "weather") parts.shift();
  const namedSlash = monthAbbreviations.includes(parts[0]?.slice(0, 3)) && /^\d{1,2}(?:st|nd|rd|th)?$/.test(parts[1] ?? "");
  const count = /^\d+$/.test(parts[0]) || namedSlash ? 3 : 1;
  const date = parts.splice(0, count).join("/");
  const view = {};
  for (const part of parts) {
    let match;
    if ((match = /^(\d+)-days?-out$/.exec(part))) view.cell = match[1] + "d";
    else if (part === "actual" || part === "latest" || part.startsWith("year-")) view.cell = part;
    else if (part.startsWith("at-")) view.at = part.slice(3).replace(/t(\d\d)-(\d\d)-(\d\d)z$/, "T$1:$2:$3Z");
    else if (part.startsWith("from-")) view.from = part.slice(5);
    else if ((match = /^(\d+)-hour$/.exec(part))) view.hours = match[1];
    else if ((match = /^(\d+)-day-history$/.exec(part))) view.days = match[1];
    else if (part.startsWith("scene-")) view.landscape = part.slice(6);
    else if (part.startsWith("model-")) view.forecast = part.slice(6);
    else if (part.startsWith("readings-")) view.observations = part.slice(9);
    else if (part === "all-years") view.years = "all";
    else if (part.startsWith("years-")) view.years = part.slice(6).replaceAll("-",",");
    else view.view = part === "past-years" ? "years" : part === "forecast-history" ? "fields" : part === "single-row" ? "single" : part;
  }
  return { date, view };
}

export function formatWeatherPath(date, state) {
  const { cell, at, from, view, hours, days, landscape, forecast, observations, years } = state;
  const lead = /^(\d+)d$/.exec(cell ?? "")?.[1];
  return [date,
    at && "at-" + at.toLowerCase().replaceAll(":", "-"),
    lead ? lead + (lead === "1" ? "-day-out" : "-days-out") : cell,
    view === "years" ? "past-years" : view === "fields" ? "forecast-history" : view === "single" ? "single-row" : view,
    hours && hours + "-hour", days && days + "-day-history",
    landscape && "scene-" + landscape, forecast && "model-" + forecast,
    observations && "readings-" + observations, years==="all" ? "all-years" :
      comparisonYears(years) ? "years-"+String(years).replaceAll(",","-") : null, from && "from-" + from,
  ].filter(Boolean).join("/");
}
