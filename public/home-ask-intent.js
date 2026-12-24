import { appActionAllowed } from "./home-ask-app-actions.js";
import { marineRegion } from "./marine-regions.js";
import { cleanAskLanguage } from "./home-ask-language.js";
import { askClarificationSchema, normalizeAskClarification } from "./home-ask-clarify.js";
import { localAskWeb } from "./home-ask-web.js";
import { localWeatherStatistics, parseWeatherStatistics, weatherAggregatePeriod } from "./weather-statistics.js";
/** Validated, read-only presentation commands for the main card. No arbitrary URLs, HTML or tools. */
import { askLocationPrefix, comparisonYears, parseAskCardPath, parseWeatherLocationPath, resolveWeatherDate } from "./weather-path.js";
import { parseWeatherSearch } from "./weather-search.js";

const views = ["day", "history", "chart", "archive", "years", "search", "forecast", "workflow", "sky", "marine", "reply", "clarify", "app"];
const metrics = ["all", "temperature", "rain", "snow", "wind"];
const sources = ["auto", "observed", "forecast"];
const dates =
  /\b(?:\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}\/\d{1,4}|day before yesterday|day after tomorrow|today|yesterday|tomorrow|(?:last |next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:in )?\d+ (?:days?|weeks?|months?|years?)(?: ago| from now))\b/gi;
const leads = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const metricWords = /\b(temperature|temp|rainfall|snowfall|rain|snow|wind)\b/g;
export const askCardSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    view: { type: "string", enum: views },
    date: { type: ["string", "null"] },
    metric: { type: "string", enum: metrics },
    source: { type: "string", enum: sources },
    event: { type:["string","null"],enum:["sunrise","sunset","first-light","last-light","moonrise","moonset","night-sky",null] },
    lead: { type: ["integer", "null"] },
    path: { type: ["string", "null"] },
    message: { type: ["string", "null"] },
    wording: { type: ["string", "null"] },
    location: { type: ["string", "null"] },
    capabilityGap: { type: ["string", "null"] },
    clarification: askClarificationSchema,
  },
  required: ["view", "date", "metric", "source", "lead", "path", "message", "wording", "location", "capabilityGap", "clarification", "event"],
};

/** Change a conversation's calendar reference without changing the user's actual location or clock. */
export function askReferenceDate(question, today) {
  const phrase = question.trim().replace(/[?!.]+$/, "");
  if (/^(?:stop pretending|use (?:the real date|today.s actual date)|reset (?:the )?reference date)$/i.test(phrase))
    return { date:null };
  const requested = /^(?:pretend|assume|imagine)\s+(?:(?:that\s+)?(?:it is|it.s|today is)\s+)(.+)$/i.exec(phrase)?.[1];
  if (!requested) return null;
  const date = requested.trim().replace(/,/g, "").replace(/\s+/g, "-").replace(/(\d)(?:st|nd|rd|th)(?=-)/ig,"$1");
  if (!/^(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{4}|[a-z]+-\d{1,2}-\d{4})$/i.test(date)) return { error:true };
  return resolveWeatherDate(date, today) ? { date:resolveWeatherDate(date, today) } : { error:true };
}

/** A bounded result-dependent workflow encoded in the existing search field. */
export function splitAskSequence(path) {
  if (typeof path !== "string" || path.length > 2048) return null;
  const parts = /^(\/.+)\/then\/(forecast-history|measurements|hourly-readings|past-years)$/.exec(path);
  return parts && !parts[1].includes("/then/") ? { path: parts[1], next: parts[2] } : null;
}

export function anchorAskToReference(card, reference) {
  if (!reference || !card) return card;
  if (card.view !== "search") {
    if (card.view === "forecast" || card.view === "reply") return card;
    if (card.view==="sky" && card.date) return {...card,locationDate:undefined};
    if (["day", "chart"].includes(card.view) && card.date && card.date < reference && card.source !== "forecast") return { ...card, locationDate:undefined };
    return null;
  }
  const sequence = splitAskSequence(card.path);
  const search = parseWeatherSearch(sequence?.path ?? card.path, reference);
  if (!search || search.error || search.examples || search.web || search.scope === "latest" || card.path === "/last-snow") return null;
  const path = (sequence?.path ?? card.path).replace(/\/$/, "")
    .replace(/\/(?:from|to)\/(?:[a-z0-9-]+\/\d{1,2}\/\d{1,4}|[a-z0-9-]+)(?=\/|$)/ig, "")
    .replace(/\/(?:last-month|last-winter|last-year|this-year|year-\d{4}|last-\d{1,4}-(?:days|years|winters)|last-calendar-year|this-calendar-year|calendar-year-\d{4})(?=\/|$)/g, "");
  // Statistical sample sizes and explicitly bounded searches keep both dates.
  const fixed = search.statistics || !search.rolling;
  return { ...card, path:path + (fixed ? "/from/" + search.from : "") + "/to/" + search.until + (sequence ? "/then/" + sequence.next : "") };
}

export function askWording(raw) {
  return typeof raw?.wording === "string" && raw.wording.length <= 240 && !/[\r\n]/.test(raw.wording) ? raw.wording : null;
}

export function askCapabilityGap(raw) {
  if (raw?.view !== "clarify" || typeof raw.capabilityGap !== "string") return null;
  const value = raw.capabilityGap.trim();
  return value.length >= 8 && value.length <= 140 && !/[\r\n@<>]|https?:/i.test(value) ? value : null;
}

const states = new Set("al ak az ar ca co ct de dc fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va wa wv wi wy".split(" "));
function displayNamedPlace(value) {
  const trailing = /^(.+)\s+([a-z]{2})$/i.exec(value);
  const separated = !value.includes(",") && trailing && states.has(trailing[2].toLowerCase()) ? trailing[1] + ", " + trailing[2] : value;
  return separated.split(",").map((part, index) => {
    const text = part.trim();
    if (index && /^[a-z]{2}$/i.test(text)) return text.toUpperCase();
    return text === text.toLowerCase() ? text.replace(/\b\p{L}/gu, ch => ch.toUpperCase()) : text;
  }).join(", ");
}

const relativePlaceDate = /\b(day before yesterday|day after tomorrow|today|tomorrow|yesterday)\b/i;
function placeDate(question) {
  const relative = relativePlaceDate.exec(question)?.[0]?.toLowerCase().replaceAll(" ", "-");
  return relative ? { locationDate:relative } : {};
}

/** Keep explicitly requested places outside the model's weather filters. */
export function namedAskLocation(question) {
  const text = question.trim().replace(/[?!.]+$/, "");
  const subject = /^(when\s+(?:did|has)\s+)([\p{L}][\p{L}\p{M} .'-]{1,58}(?:,\s*[\p{L} .'-]{2,30})?)(\s+(?:last|most recently)\b.*)$/iu.exec(text);
  if (subject && !/^(?:we|it|there|you|they|snow|rain|the weather)$/i.test(subject[2].trim()) && askLocationPrefix(subject[2]))
    return { location:displayNamedPlace(subject[2].trim()), question:subject[1] + "it" + subject[3].replace(/\b(?:get|receive|see|have)\s+snow(?:fall)?$/i, "snow") };
  const suffix = /\s+(?:in|near|around|at|for)\s+([\p{L}][\p{L}\p{M} .'-]{1,60}(?:,\s*[\p{L} .'-]{2,30})?)$/iu.exec(text);
  if (suffix) {
    const tail = /\s+(day before yesterday|day after tomorrow|today|tomorrow|yesterday)$/i.exec(suffix[1]);
    const place = tail ? suffix[1].slice(0,tail.index) : suffix[1];
    // A terminal unit or scope phrase is not a geocodable named place.
    if (/^(?:me|us|you|them|each|every|both|all|either|neither|coverage|measurements?|station (?:data|records|observations)|inches?|feet|mm|cm|mph|kmh|knots?|celsius|fahrenheit)(?:$|[\s,])/i.test(place)) return null;
    const region=marineRegion(place);
    if (region && /\b(?:wave|waves|offshore|surf)\b/i.test(text.slice(0,suffix.index)))
      return { location:region.name, question:text.slice(0,suffix.index)+(tail ? " "+tail[1] : ""),...placeDate(text) };
    if (!/^(?:a |an |the |this |that |these |those |last |next |our |my |any |one |two |three |four |five |over |at |least |most |both |those |each |every |either |neither |several |all )|^(?:advance|hours?|days?|today|tomorrow|yesterday|here|there|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|spring|summer|fall|autumn|winter)$/i.test(place) && askLocationPrefix(place))
      return { location:displayNamedPlace(place.trim()), question:text.slice(0,suffix.index) + (tail ? " " + tail[1] : ""), ...placeDate(text) };
  }
  return null;
}

// Match complete words; a provider must not infer a different city from
// time phrases or send location lookups for an unmentioned place.
export function groundedAskLocation(place,question) {
  if(typeof place!=="string" || typeof question!=="string" || !askLocationPrefix(place))return null;
  const name=place.split(",")[0].trim();
  if(/^(?:here|there|near me|current location|today|tomorrow|yesterday|(?:both|those|each|the|next|last) (?:hours?|days?|times?|location|place))$/i.test(name))return null;
  const words=text=>(" "+text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()+" ");
  return words(question).includes(words(name)) ? place : null;
}

export function validateAskCard(raw, today) {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).some((key) => !askCardSchema.required.includes(key) && key !== "locationDate" && key !== "years" && key !== "from") ||
    !views.includes(raw.view)
  )
    return null;
  const location = typeof raw.location === "string" ? raw.location.trim() : null;
  if (location && !askLocationPrefix(location)) return null;
  const relative = typeof raw.locationDate === "string" && /^(?:day-before-yesterday|day-after-tomorrow|today|tomorrow|yesterday)$/.test(raw.locationDate) ? raw.locationDate : null;
  const clarification=normalizeAskClarification(raw.clarification);
  const place = { ...(location ? { location, ...(relative ? { locationDate:relative } : {}) } : {}),
    ...(clarification ? {clarification} : {}) };
  if (raw.view==="app") return appActionAllowed(raw.path) && !location ? {view:"app",path:raw.path} : null;
  if (raw.view==="reply") {
    const message=cleanAskLanguage(raw.message);
    return message && message.length<=2400 ? {view:"reply",message,...(clarification ? {clarification} : {})} : null;
  }
  if (raw.view === "clarify") {
    return {view:"clarify",...(clarification ? {clarification} : {})};
  }
  if (raw.view === "forecast" || raw.view === "workflow") return { view: raw.view, ...place };
  if (raw.view === "search") {
    if (typeof raw.path !== "string" || raw.path.length > 2048 || !/^\/[a-z0-9/.+-]+$/i.test(raw.path)) return null;
    if (raw.path === "/last-snow") return { view: "search", path: raw.path, ...place };
    const sequence = splitAskSequence(raw.path);
    if (sequence) {
      if (sequence.path === "/last-snow") return { view: "search", path: raw.path, ...place };
      const first = parseWeatherSearch(sequence.path, today);
      return first?.scope === "past" && !first.error && !first.examples && !first.statistics && !first.comparison && !first.web
        ? { view: "search", path: raw.path, ...place } : null;
    }
    if (raw.path.includes("/then/")) return null;
    const search = parseWeatherSearch(raw.path, today);
    return search && !search.examples && !search.error ? { view: "search", path: raw.path, ...place } : null;
  }
  const date = typeof raw.date === "string" && /^\d{4}-\d\d-\d\d$/.test(raw.date) && resolveWeatherDate(raw.date, today);
  const metric = raw.metric ?? "all",
    source = raw.source ?? "auto";
  if (raw.view==="marine") return date && date>=today ? {view:"marine",date,...place} : null;
  if (raw.view==="sky") return date && date>="1900-01-01" && date<="2100-12-31" &&
    ["sunrise","sunset","first-light","last-light","moonrise","moonset","night-sky"].includes(raw.event) ?
    {view:"sky",date,event:raw.event,...place} : null;
  if (!date || date < "1940-01-01" || !metrics.includes(metric) || !sources.includes(source)) return null;
  if (raw.view === "archive" && (!Number.isInteger(raw.lead) || raw.lead < 1 || raw.lead > 10)) return null;
  if (source === "observed" && date > today) return null;
  const years=raw.view==="years" ? comparisonYears(raw.years,Number(date.slice(0,4))) : null;
  if(raw.years!==null && raw.years!==undefined && !years)return null;
  const from=raw.view==="years" && typeof raw.from==="string" && /^\d{4}-\d\d-\d\d$/.test(raw.from) ?
    resolveWeatherDate(raw.from,today) : null;
  if(raw.from!==null && raw.from!==undefined && (!from || from>date ||
    Date.parse(date)-Date.parse(from)>11*86_400_000))return null;
  return {
    view: raw.view,
    ...place,
    date,
    metric: raw.view === "chart" ? metric : "all",
    source,
    ...(raw.view === "archive" ? { lead: raw.lead } : {}),
    ...(years ? {years:years.join(",")||"none"} : {}),
    ...(from ? {from} : {}),
  };
}

export const requestsPlot = text => /\b(?:plots?|charts?|graphs?|visualize|histogram|heat\s?map|scatterplot|boxplot)\b/i.test(text);
const hasGroupedOrLongRange = text =>
  /\b(?:per|by|for each|across|grouped by)\s+(?:calendar\s+)?(?:day|week|month|season|winter|spring|summer|fall|autumn|year|decade)s?\b/i.test(text) ||
  /\b(?:last|past|previous|next|over|during)\s+(?:(?:[0-9]+|one|two|three|four|five|six|seven|eight|nine|ten|fifty|a)\s+)?(?:days?|weeks?|months?|winters?|seasons?|years?|decades?)\b/i.test(text) ||
  /\b(?:between|from)\s+(?:19|20)\d\d\b|\b(?:snowfall|snow|rain|freezing|sunny|clear|hot|cold) days\b|\b(?:number of|count of|average|total|cumulative)\b/i.test(text);
function simpleHourlyRequest(text) {
  let dateCount=0;
  const withoutDate=text.replace(dates,match=>{
    // A bare duration ("10 days") isn't a request for a particular day.
    if(/^\d+ (?:days?|weeks?|months?|years?)$/.test(match))return match;
    dateCount++;
    return " ";
  });
  if(dateCount>1 || hasGroupedOrLongRange(text))return false;
  const residue=withoutDate
    .replace(/^(?:please |now |then )+/,"")
    .replace(/\b(?:hour by hour|by hour|hour-by-hour)\b/g,"hourly")
    .replace(/\b(?:plot|chart|graphs?|show|open|me|the|a|for|on|hourly|actual|measured|observed|recorded|forecast(?:ed)?|predicted|weather|conditions?|temperature|temp|rain(?:fall)?|snow(?:fall)?|wind)\b/g," ")
    .trim();
  // This fast path must consume the entire request, not just the graph keyword and a metric.
  return !residue;
}
function winterRequest(text) {
  const grouping=/\b(?:per|by|each)\s+((?:snow )?year|winter)\b/i.exec(text)?.[1];
  if(!requestsPlot(text) || !grouping || !/\bsnow(?:fall)?\b/i.test(text)) return null;
  const days=/\b(?:snow(?:fall)? days|days (?:with|of) snow(?:fall)?|number of days|count of days)\b/i.test(text);
  const total=/\b(?:total(?: amount of)? snow(?:fall)?|amount of snow(?:fall)?|and (?:total )?snow(?:fall)? (?:per|by|each))\b/i.test(text);
  const window=/\b(?:past|last)\s+(\d{1,4}|a decade|decade|ten|twenty|fifty)\s*(?:years?|winters?)?\b/i.exec(text)?.[1]?.toLowerCase();
  const count=window ? Number(window)||({ten:10,twenty:20,fifty:50,decade:10,"a decade":10})[window] : undefined;
  const estimate=/\b(?:using|from|based on) (?:historical |era5 )?estimates\b/i.test(text) &&
    !/\b(?:no|not|without) (?:historical )?estimates\b/i.test(text);
  return {count,estimate,snowYear:grouping.toLowerCase()!=="winter",metric:days && total ? "both" : days ? "days" : total ? "totals" : undefined};
}
export function askPlotScopeIssue(question,card,today) {
  if(!requestsPlot(question) || question.trimStart().startsWith("/") ||
    card?.path?.startsWith("/web-search/")) return null;
  if(card?.view==="reply") return {
    message:"The model returned text instead of a chart.",
    repair:"The user asked for a visualization. Return a supported chart query or a workflow that retrieves and renders the requested series. Do not return a plain reply.",
  };
  if(card && !["workflow","clarify"].includes(card.view) && /\b(?:plus|alongside|as well as)\b/i.test(question)) return {
    message:"The proposed view doesn’t include all the requested chart series.",
    repair:"Use a workflow to retrieve and combine each requested measure. Preserve the requested grouping and time range.",
  };
  const winter=winterRequest(question);
  if(winter){
    if(card?.view==="clarify" && !winter.count) return null;
    const query=parseWeatherStatistics(card?.path,today);
    const end=typeof today==="string" && /^\d{4}-\d\d-\d\d$/.test(today) ?
      Number(today.slice(0,4))-(today.slice(5)<(winter.snowYear ? "08-01" : "03-01") ? 1 : 0) : null;
    if(!query?.winterSeries || Boolean(query.snowYear)!==winter.snowYear || query.estimate!==winter.estimate || (winter.metric && query.winterMetric!==winter.metric) ||
      (winter.count && (query.winters!==winter.count || end===null || Number(query.until.slice(0,4))!==end))){
      const series=(winter.metric==="days" ? "days-" : winter.metric==="totals" ? "totals-" : "")+(winter.snowYear ? "by-year" : "by-winter");
      const period=winter.snowYear ? "years" : "winters";
      const supported=winter.count>=2 && winter.count<=80 && end!==null && end-winter.count>=1940;
      return {message:"The proposed chart dropped the requested snowfall measure, season grouping, or date range. I didn’t run it.",
        repair:"Use a direct search view that preserves all requested snowfall measures, grouping ("+(winter.snowYear ? "August–July" : "December–February")+"), and the entire requested span. "+
          (supported ? "Use the weather search path /stats/snow/"+series+"/in/past/last-"+winter.count+"-"+period+(winter.estimate ?" with /estimates between /past and the time window":"")+
            " for these completed "+period+"." : "If the exact span isn't supported, explain the limit rather than showing a different period.")};
    }
    return null;
  }
  const proposed=card?.view==="search" ? parseWeatherStatistics(card.path,today) : null;
  if((["chart","day","archive","history","forecast"].includes(card?.view) ||
      proposed?.aggregate && !proposed.monthOfYear && !proposed.winterSeries && !proposed.rankYears) && hasGroupedOrLongRange(question))return {
    message:"The proposed view dropped part of the requested grouping or time range. I didn’t run it.",
    repair:"Keep the user's full requested time range, grouping, measure and units. A single-day forecast is not a substitute for a grouped or multi-period chart. If one query cannot preserve all the series, return a workflow.",
  };
  return null;
}

/** Last-chance recovery is deliberately smaller than the model's language.
 * It matches the whole request, including metric, full season scope and count. */
export function exactWinterRecovery(question,today) {
  const raw=question.trim().toLowerCase().replace(/[?!.]+$/,"").replace(/\s+/g," ");
  const match=/^(?:(?:please|now) )?(?:plot|graph|chart|show)(?: me)? (?:the )?(?:(?:number|count) of )?(snow(?:fall)? days|days (?:of|with) snow(?:fall)?|(?:total )?snow(?:fall)?|snow(?:fall)? days and (?:total )?snow(?:fall)?|days and snowfall) (?:(?:per|by|for each) (winter|(?:snow )?year)) (?:(?:for|over|in) )?(?:the )?(?:past|last) (\d{1,2}|ten|twenty|fifty|a decade|decade) (?:years|winters)( using (?:historical |era5 )?estimates)?$/.exec(raw);
  if(!match)return null;
  const [,measure,group,length,estimates]=match;
  const count=Number(length)||({ten:10,twenty:20,fifty:50,"a decade":10,decade:10})[length];
  const mode=(/ and /.test(measure) ? "" : /\bdays\b/.test(measure) ? "days-" : "totals-")+"by-"+(group==="winter" ? "winter" : "year");
  const path="/stats/snow/"+mode+"/in/past"+(estimates ? "/estimates" : "")+"/last-"+count+(group==="winter" ? "-winters" : "-years");
  const plan=parseWeatherStatistics(path,today);
  return plan?.winterSeries && !plan.error ? {view:"search",path} : null;
}

/** An exact annual request can be checked independently of the model's proposed boundaries. */
export function exactSnowYearQuery(question,today) {
  if(!/\b(?:year|(?:19|20)\d{2})\b/i.test(question) || /\b(?:calendar year|winter)\b/i.test(question))return null;
  const card=localWeatherStatistics(question,today);
  const query=parseWeatherStatistics(card?.path,today);
  if(!query?.aggregate || query.error || !query.snowYear && !(
    query.from.endsWith("-08-01") &&
    (query.field==="snow" || query.groups.some(group=>group.some(check=>check.field==="snow"))))) return null;
  return {card,query};
}
export function askSnowYearIssue(expected,candidate,today) {
  if(!expected)return null;
  const want=expected.query, got=parseWeatherStatistics(candidate?.path,today);
  if(candidate?.view==="search" && !candidate.location && got?.aggregate && !got.error &&
     (want.snowYear===got.snowYear) && got.from===want.from && got.until===want.until && got.field===want.field &&
     got.operation===want.operation && Boolean(got.rankYears)===Boolean(want.rankYears) &&
     got.estimate===want.estimate && got.output===want.output && JSON.stringify(got.groups)===JSON.stringify(want.groups))return null;
  return {message:"The proposed query did not preserve the August–July snow year.",repair:"Use the exact snow-year search path "+expected.card.path+
    ". Snow years run August 1 to July 31, not January to December."};
}

/** Reject high-risk semantic downgrades even when a path is syntactically valid. */
export function askCapabilityIssue(question, card) {
  if (!card || question.trimStart().startsWith("/")) return null;
  const path = card.path ?? "";
  if (path.startsWith("/web-search/")) return null; // Sources are not presented as a structured weather answer.
  const dependentView = /\bthen (?:show|open|pull up) (?:me )?(?:the )?(?:forecast history|past years|(?:station |hourly )?readings|measurements)\b/i.test(question);
  if (dependentView && !splitAskSequence(path)) return {
    gap:"A forecast history or measurements view for the matching day",
    message:"This request needs a second step on the matching day. The proposed plan didn’t include it.",
  };
  const stats = /\b(?:what (?:percent(?:age)?|fraction|share)|how often|how many days|success rate|hit rate)\b/i.test(question);
  if (stats && !/^\/stats\//.test(path)) return { gap:"A statistic for the requested weather and forecast conditions",
    message:"This question needs a statistic, not a list of matching days." };
  if (/\blight(?:n)?ing\b/i.test(question) && !/\bthunderstorms?\b/i.test(question) &&
    /^\/stats\/observed-lightning\/forecast-thunder\//.test(path)) return {
    gap:"Lightning-specific forecasts for statistical comparison", record:true,
    message:"A thunderstorm forecast isn’t a lightning forecast. I won’t substitute it for one.",
  };
  if (/\bfollowed by\b|\b(?:the )?next day (?:was|were|it)\b|\bdays? later\b/i.test(question) &&
    !/\/(?:followed-by|next-day|\d+-days?-later)\//.test(path)) return {
    gap:"A linked-day query that preserves every requested stage",
    message:"This request needs a linked-day search. The proposed plan dropped that condition, so I didn’t run it.",
  };
  if (/\bforecast\b[^?.!]{0,100}\b(?:revised|revision|increas(?:e|ed|ing)|decreas(?:e|ed|ing)|changed)\b/i.test(question) &&
    /\b(?:by|more than|over|at least)\b/i.test(question) && !/^\/revisions\//.test(path)) return {
    gap:"Forecast-change comparison for the requested metric",
    message:"This needs a comparison between forecast snapshots. The proposed plan wasn’t a revision search.",
  };
  if (/\bforecast(?:ed)?\b/i.test(question) && /\b(?:actual(?:ly)?|observed|measurements)\b/i.test(question) &&
    /\b(?:difference|compared|warmer|cooler|colder|error|wrong|missed)\b/i.test(question) && !/^\/(?:forecast-error|stats)\//.test(path)) return {
    gap:"Forecast-to-measurement comparison for the requested metric",
    message:"This needs a forecast-versus-measurement comparison, not a search of either record alone.",
  };
  if (/\b(?:measurements only|only (?:actual|observed|measured)|no estimates|not estimates)\b/i.test(question) &&
    (/\/(?:estimates|estimated|prefer-observed)(?:\/|$)/.test(path) || path === "/last-snow")) return {
    gap:"A measured-only search for the requested weather condition",
    message:"You asked for measurements only. The proposed plan would have allowed estimates, so I didn’t run it.",
  };
  if (!card.location && /\b(?:at|in|near)\s+\d{1,6}\s+[\p{L}\d .'-]+\b(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr)\b/iu.test(question)) return {
    gap:"Ask searches for exact street addresses", record:true,
    message:"This search needs an address. Pick the address in the location selector first; I didn’t search Near me.",
  };
  return null;
}

/** Exact, self-contained snowfall streaks use linked completed days, not a forecast or a model guess. */
export function exactSnowStreak(question, today) {
  if (typeof question !== "string") return null;
  const text = question.trim().replace(/[?!.]+$/, "");
  const match = /^(?:when (?:was|is) the last (?:time|day)(?: (?:we|it) (?:got|had|saw|received))?|when did (?:we|it) last (?:get|have|see|receive)) (two|three|four|five|six|seven|[2-7]) (?:consecutive snow(?:fall)? days|snow(?:fall)? days (?:in a row|straight)|days (?:of|with) snow(?:fall)? (?:in a row|straight))(?: (here|near me)| (in|near|around|at|for) ([\p{L}][\p{L}\p{M} .'\-]{1,60}(?:,\s*[\p{L} .'\-]{2,30})?))?(?:[ ,]+(?:measurements only|no estimates))?$/iu.exec(text);
  if (!match) return null;
  const named = match[4] ? namedAskLocation("Snow " + match[3] + " " + match[4]) : null;
  if (match[4] && (!named || named.locationDate || /\b(?:today|yesterday|tomorrow|last|next|this)\s+(?:\w+\s*)*$/i.test(match[4]))) return null;
  const n = ["two", "three", "four", "five", "six", "seven"].indexOf(match[1].toLowerCase()) + 2;
  const condition = "snow/gt/0/in";
  const path = "/" + Array(Number(match[1]) || n).fill(condition).join("/followed-by/") + "/past/measurements";
  return validateAskCard({ view: "search", path, ...(named ? { location: named.location } : {}) }, today);
}

// An unqualified request for the most recent snowfall maps to the existing
// observation search. Compound questions, dates and thresholds are not covered.
const lastSnowQuestion = /^(?:when did it (?:last snow|snow last)|(?:when was (?:the )?)?last (?:snowfall|snow)|when (?:was|is) the last (?:time|day) (?:(?:we|it) (?:got|had|saw|received) snow(?:fall)?|it snowed)|when did (?:we|it) last (?:get|have|see|receive) snow(?:fall)?)$/;
/** The Ask fast path is opt-in per grammar, never "whatever the local parser returned." */
export function automaticAskCard(question, context, { firstQuestion, explicitReferenceOnly = false, exact = false } = {}) {
  if(typeof question!=="string" || !question.trim())return null;
  const text=question.trim();
  if(exact || text.startsWith("/"))return localAskCard(text,context);
  const q=text.toLowerCase().replace(/[?!.]+$/,"").trim();
  if(/^(?:and|now|then|what about|how about|same|instead)\b/.test(q))return null;
  const card=localAskCard(text,context);
  if(!card || card.location || card.clarification)return null;
  if(card.view==="reply") {
    // A bare one-operation expression doesn't require interpretation.
    const arithmetic=q.replace(/^(?:what is|what's|calculate|compute|solve)\s+/,"");
    return /^-?(?:\d+(?:\.\d+)?|\.\d+)\s*[+*/×÷−-]\s*-?(?:\d+(?:\.\d+)?|\.\d+)\s*=?$/.test(arithmetic) ? card : null;
  }
  if(["forecast","sky","marine"].includes(card.view))return card;
  if(!firstQuestion && !explicitReferenceOnly)return null;
  if(card.view==="day")return /^(?:(?:show|open|pull up)(?: me)?\s+)?(?:(?:the )?(?:weather|forecast|day overview)\s+(?:for |on )?)?(?:today|tomorrow|yesterday|\d{4}-\d\d-\d\d)$/.test(q) ? card : null;
  if(card.view==="chart")return simpleHourlyRequest(q) ? card : null;
  if(card.view==="search" && /^how many (?:snow(?:fall)? days|days (?:with|of) snow(?:fall)?) (?:so far this year|this year so far)$/.test(q) &&
     exactSnowYearQuery(q,context.today)) return card;
  if(card.view==="search" && card.path==="/last-snow" && lastSnowQuestion.test(q))return card;
  return null;
}

/** Recognize plain requests without sending text to a provider. Ambiguous requests can go to an opted-in model. */
// A small arithmetic grammar, not an evaluator for model- or user-supplied code.
export function localAskArithmetic(text) {
  const expression=text.trim().replace(/^(?:what (?:is|are)|what's|calculate|compute|solve)\s+/i,"")
    .replace(/[=?]+$/,"").trim().replace(/×/g,"*").replace(/÷/g,"/").replace(/−/g,"-");
  if(expression.length>96 || !/^[\d.+*/()\s-]+$/.test(expression) ||
    /^\d{4}-\d{1,2}-\d{1,2}$|^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(expression)) return null;
  const tokens=expression.match(/(?:\d+(?:\.\d*)?|\.\d+)|[()+*/-]/g) ?? [];
  if(tokens.join("")!==expression.replace(/\s+/g,"") || tokens.length>40) return null;
  let cursor=0, operators=0;
  function atom() {
    const token=tokens[cursor++];
    if(token==="(") {
      const value=sum();
      if(tokens[cursor++]!==")") return NaN;
      return value;
    }
    if(token==="+" || token==="-") return (token==="-"?-1:1)*atom();
    return token && /^\d|^\./.test(token) ? Number(token) : NaN;
  }
  function product() {
    let value=atom();
    while(tokens[cursor]==="*" || tokens[cursor]==="/") {
      const op=tokens[cursor++], right=atom();
      operators++;
      value=op==="*" ? value*right : value/right;
    }
    return value;
  }
  function sum() {
    let value=product();
    while(tokens[cursor]==="+" || tokens[cursor]==="-") {
      const op=tokens[cursor++], right=product();
      operators++;
      value+=op==="+" ? right : -right;
    }
    return value;
  }
  const value=sum();
  if(!operators || cursor!==tokens.length || Number.isNaN(value)) return null;
  return {view:"reply",message:Number.isFinite(value) ? String(Number(value.toPrecision(12))) : "Undefined."};
}

export function localAskCard(question, { today, selected = today, previous = null }) {
  const arithmetic=localAskArithmetic(question);
  if(arithmetic) return arithmetic;
  const q = question
    .trim()
    .toLowerCase()
    .replace(/[?!.]+$/, "");
  if (q.startsWith("/")) {
    const address = parseWeatherLocationPath(q);
    if (address.kind === "in" && !address.invalid) {
      const card = localAskCard(address.path, { today, selected, previous });
      return card ? validateAskCard({ ...card, location:address.names.join(", ") }, today) : null;
    }
    const link = parseAskCardPath(q);
    if (link) {
      const { model: _model, ...card } = link;
      return validateAskCard(card.view === "search" ? card : { ...card, date: resolveWeatherDate(card.date, today) }, today);
    }
    return validateAskCard({ view: "search", path: q }, today);
  }
  const web = localAskWeb(question);
  if (web) return web;
  const named = namedAskLocation(question);
  if (named) {
    const c = localAskCard(named.question, { today, selected, previous });
    return c ? validateAskCard({
      ...c, ...(c.path === "/last-snow" ? { path:"/snow/gt/0/in/past" } : {}), location:named.location, locationDate:named.locationDate,
    }, today) : null;
  }
  const marine=/^(?:(?:how (?:big|high|large) (?:are|will|were) (?:the )?waves(?: be)?|(?:what (?:is|are|will be) |what's |show (?:me )?)(?:the )?(?:offshore )?(?:wave (?:height|forecast)|waves)|(?:offshore )?waves)(?: (?:on |for )?(.+?))?(?: be)?)$/.exec(q);
  if(marine){
    const date=resolveWeatherDate((marine[1] ?? "today").replace(/\s+/g,"-"),today);
    if(date && date>=today) return {view:"marine",date};
  }
  const night = /^(?:(?:show (?:me )?|what(?: is|'s) )(?:the )?)?(?:night sky|moon phase)(?: (?:on |for )?(.+))?$/.exec(q);
  if(night) {
    const date=resolveWeatherDate((night[1] ?? "today").replace(/^tonight$/,"today").replace(/\s+/g,"-"),today);
    if(date) return {view:"sky",date,event:"night-sky"};
  }
  const solar = /^(?:(?:when|what time) (?:is|was|will be|will there be) |(?:show|tell) me (?:the )?time (?:of|for) |what time is |show (?:me )?)?(?:the )?(sunrise|sunset|first light|last light|moonrise|moonset)(?: (?:on |for )?(.+?))?(?: be)?$/.exec(q);
  const naturalSolar = /^(?:when|what time) (?:does|did|will) the (sun|moon) (rise|set)(?: (?:on )?(.+))?$/.exec(q);
  if (solar || naturalSolar) {
    const when=solar?.[2] ?? naturalSolar?.[3] ?? "today";
    const day=resolveWeatherDate(when.replace(/\s+/g,"-"),today);
    const event=(solar?.[1] ?? naturalSolar[1]+naturalSolar[2]).replaceAll(" ","-");
    if(day) return {view:"sky",date:day,event};
  }
  if (/^(?:back(?: to (?:the )?forecast)?|(?:show (?:me )?|go to )?(?:the )?(?:regular forecast|forecast grid)|reset view)$/.test(q))
    return { view: "forecast" };
  if (lastSnowQuestion.test(q) || /^(?:when did it (?:last snow|snow last)|(?:when was (?:the )?)?last (?:snowfall|snow))(?:[ ,]+(?:and )?how much(?: (?:snow|fell|did we get|did it snow))?)?$/.test(q))
    return { view: "search", path: "/last-snow" };
  if (/^when (?:(?:is|was) the last (?:day|time) (?:we|it) (?:got|had|saw|received)|did (?:we|it) last (?:get|have|see|receive)) (?:over|more than|greater than) (?:a|one|1) (?:foot|ft) of snow(?:fall)?$/.test(q))
    return { view: "search", path: "/snow/gt/12/in/past" };
  const statistic = localWeatherStatistics(q, today);
  if (statistic) return statistic;
  const pastHigh = /^when (?:was|is) the last (?:day|time) (?:it was |we (?:had|hit) )?(over|more than|at least|under|below) (-?\d+(?:\.\d+)?)\s*(?:degrees?|°)(?:\s*([fc]))?$/.exec(q);
  if (pastHigh) {
    const [, threshold, amount, unit = "f"] = pastHigh;
    const op = threshold === "at least" ? "gte" : ["under","below"].includes(threshold) ? "lt" : "gt";
    return { view:"search", path:"/high/" + op + "/" + amount + "/" + unit + "/past" };
  }
  const revision = /^when (?:is|was) the last (?:time|day) (?:a |the )?forecast (?:got |was )?revised (?:by )?(?:the )?(hi|high|lo|low) (increasing|decreasing|rising|falling|going up|going down|jumping|dropping) by (over|more than|at least) (\d+(?:\.\d+)?)\s*(?:degrees?|°)(?:\s*([fc]))?$/.exec(q);
  if (revision) {
    const [, rawMetric, direction, threshold, amount, unit = "f"] = revision;
    const down = /decreas|fall|down|drop/.test(direction);
    const op = down ? (threshold === "at least" ? "lte" : "lt") : (threshold === "at least" ? "gte" : "gt");
    return { view: "search", path: "/revisions/" + (rawMetric.startsWith("h") ? "high" : "low") + "/" + op + "/" + (down ? "-" : "") + amount + "/" + unit };
  }
  const linkedSnow = /^when (?:did we last (?:get|have|receive)|was the last (?:day|time) we (?:got|had|received))\s*(?:(at least|over|more than|greater than)\s+)?(half an?|an?|one|\d+(?:\.\d+)?|\.\d+)\s*(?:inches|inch|in|["″]) of snow(?:fall)?\s*(?:followed by(?: a)?|and the next day was(?: a)?)\s+sunny(?: day)?\s+(?:with )?(?:(?:a )?(?:lo|low) over (-?\d+)(?:\s*(?:degre(?:e|s)s?|°|f))?\s+and\s+)?(?:a )?(?:high )?over (-?\d+)(?:\s*(?:degrees?|°|f))?(?:,?\s+and then it rained the following day)?$/.exec(q);
  if (linkedSnow) {
    const [, cmp, amount, low, high] = linkedSnow;
    const quantity = /^half/.test(amount) ? 0.5 : Number.isFinite(Number(amount)) ? Number(amount) : 1;
    const op = !cmp || cmp === "at least" ? "gte" : "gt";
    return { view: "search", path: "/snow/" + op + "/" + quantity + "/in/followed-by/prefer-observed/condition/is/clear"
      + (low !== undefined ? "/and/low/gt/" + low + "/f" : "") + "/and/high/gt/" + high + "/f"
      + (/it rained the following day$/.test(q) ? "/followed-by/prefer-observed/rain/gt/0/in" : "") + "/past" };
  }
  // Keep a small deterministic grammar for common single-metric questions.
  const comparison = /^(?:when (?:is|was) the last (?:time|day)(?: (?:we|it) (?:got|received|recorded|had|rained))?|when did (?:we last (?:get|see|receive|record|have)|it last rain))\s*(?:(>=|≤|≥|<=|>|<|=|at least|no less than|more than|over|greater than|at most|no more than|less than|under|exactly)\s*)?(half an?|a|an|one|\d+(?:\.\d+)?|\.\d+)\s*(inches|inch|in|mm|cm|["″])(?:\s+(or more|or less))?(?: of)?(?: (rain(?:fall)?|snow(?:fall)?))?(?: (?:in|over) (?:a|one|1) day)?$/.exec(q);
  if (comparison && (/\brain(?:fall|ed)?\b|\bsnow(?:fall)?\b/.test(q))) {
    const [, before, value, unit, after, metric] = comparison;
    if (before && after) return null;
    const operator = before ?? after;
    const op = !operator || /^(?:>=|≥|at least|no less than|or more)$/.test(operator) ? "gte" :
      /^(?:<=|≤|at most|no more than|or less)$/.test(operator) ? "lte" :
      /^(?:<|less than|under)$/.test(operator) ? "lt" : /^(?:=|exactly)$/.test(operator) ? "eq" : "gt";
    const quantity = /^half/.test(value) ? 0.5 : Number(value) || (/^(?:a|an|one)$/.test(value) ? 1 : 0);
    return { view: "search", path: "/" + (metric?.startsWith("snow") ? "snow" : "rain") + "/" + op + "/" + quantity
      + "/" + (unit === "mm" || unit === "cm" ? unit : "in") + "/past" };
  }
  const candidates = [...q.matchAll(dates)].map((match) => match[0]);
  if (new Set(candidates).size > 1 || /\b(?:instead of|except|excluding|versus|vs\b|compare .* (?:with|to))/.test(q)) return null;
  const undated = q.replace(dates, "");
  if (/\b(?:in|near|around|at)\s+(?:(?:[a-z]|\d)\S*)/.test(undated.replace(/\b(?:in advance|at least)\b/g, ""))) return null;
  const explicitDay = candidates[0] && resolveWeatherDate(candidates[0].replace(/ from now$/, "-from-now").replaceAll(" ", "-"), today);
  const leadWord = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)[ -]+days? (?:out|before|ahead)\b/.exec(q)?.[1];
  const lead = leadWord && (/^\d+$/.test(leadWord) ? Number(leadWord) : leads.indexOf(leadWord));
  const words = [...q.matchAll(metricWords)].map(([, value]) => (value === "temp" ? "temperature" : value.replace(/fall$/,"")));
  const metricSet=new Set(words);
  const metric = metricSet.size === 1 ? words[0] : "all";
  const chart = /\b(?:plot|chart|graphs?|hourly|hour.by.hour)\b/.test(q);
  // This fallback only knows how to open one day's hourly view. The statistics parser above
  // gets first refusal; if it didn't account for the grouping or range, use the model.
  if(chart && (!simpleHourlyRequest(q) || metricSet.size>1))return null;
  const history =
    /\b(?:forecast history|history of (?:the )?forecasts?|how .*forecast.*chang|what .*predict|leading up|forecast revisions?|storm replay|history)\b/.test(
      q,
    );
  const years = /\b(?:past years|other years|previous years|year.over.year)\b/.test(q);
  const follow = /^(?:and|what about|how about|same (?:for|on))\b/.test(q);
  const simpleDay =
    /^(?:(?:show|open|pull up)(?: me)?\s+)?(?:(?:the )?(?:weather|forecast|day overview)\s+(?:for |on )?)?(?:today|tomorrow|yesterday|\d{4}-\d\d-\d\d)$/.test(
      q,
    ) || /\b(?:overview|day summary|weather (?:on|for|yesterday|tomorrow|today)|weather like)\b/.test(q);
  if (/\b(?:find|search|when (?:did|will|was)|more than|less than|at least)\b/.test(q)) return null;
  if (!chart && !history && !years && !simpleDay && !lead && !(explicitDay && (follow || words.length)) && !(follow && words.length))
    return null;
  const nextView = years
    ? "years"
    : lead
      ? "archive"
      : history
        ? "history"
        : chart
          ? "chart"
          : follow && previous && ["day", "history", "chart", "archive", "years"].includes(previous.view)
            ? previous.view
            : "day";
  return validateAskCard(
    {
      view: nextView,
      date: explicitDay || (follow && previous?.date) || selected,
      metric: metric === "all" && !words.length && follow ? (previous?.metric ?? "all") : metric,
      source: /\b(?:actual|measured|observed|recorded)\b/.test(q)
        ? "observed"
        : /\b(?:forecast(?:ed)?|predicted)\b/.test(q) && ["chart", "day"].includes(nextView)
          ? "forecast"
          : follow
            ? (previous?.source ?? "auto")
            : "auto",
      lead: lead || (follow ? previous?.lead : null),
    },
    today,
  );
}
