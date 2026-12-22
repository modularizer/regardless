import { renderStationArchive, validArchiveBatch } from "./home-ask-archive-plan.js";
import { explicitForecastWeekdays, requestedClockTimes } from "./home-ask-calendar.js";
import { shouldAskClarification } from "./home-ask-clarify.js";
import { normalizeAskAnnotations } from "./home-ask-annotations.js";
import { cleanAskLanguage } from "./home-ask-language.js";
import { webCitationLink } from "./home-ask-web.js";
import { requestsPlot, groundedAskLocation } from "./home-ask-intent.js";
import { askLocationPrefix, resolveWeatherDate } from "./weather-path.js";
import { localWeatherStatistics, monthlyWeatherEvidence, parseWeatherStatistics, weatherAggregatePeriod } from "./weather-statistics.js";

const tidy = (value, max) => cleanAskLanguage(value).replace(/\s+/g," ").slice(0,max);
const date = value => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString().slice(0,10) === value;
const privateText = /https?:\/\/|@|\b(?:password|access token|api key|secret key)\b|[+-]?\d{1,3}\.\d{3,}\s*[,;]\s*[+-]?\d{1,3}\.\d{3,}|\b\d{1,6}\s+[\p{L}\d .'-]+\b(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr)\b/iu;

export function asksToAnnotateWeather(question) {
  const action=typeof question==="string" && /^\s*(?:(?:please|now|and|then)\s+|(?:can|could|would) you\s+)*(circle|highlight|outline|emphasize|animate|pulse|style)\b/i.exec(question);
  if(!action)return null;
  const verb=action[1].toLowerCase();
  return {effect:verb==="circle" || verb==="outline" ? "circle" :
    verb==="highlight" || verb==="emphasize" ? "highlight" : verb==="pulse" ? "pulse" : null};
}
export function wantsDomEdit(question) {
  if(typeof question!=="string" || asksToAnnotateWeather(question))return false;
  return /^\s*(?:(?:please|now|and|then)\s+|(?:can|could|would) you\s+)*(?:animate|make|move|recolor|resize|style|shift|position|rotate|stretch|add|remove|change|edit)\b/i.test(question) &&
    /\b(?:on[ -]?screen|logo|wordmark|header|heading|element|component|tab|webpage|interface|page|panel|card|banner|layout|button)\b/i.test(question);
}
const viewportTarget=/\b(?:(?:full|whole|entire)\s+(?:screen|page|app|viewport|tab)|full[- ]?screen|viewport|all over (?:the )?(?:screen|page|app))\b/i;
/** Resolve presentation scope corrections against turns from this chat, not the weather view. */
export function wantsViewportEdit(question,recent=[]) {
  if(typeof question!=="string" || !viewportTarget.test(question))return false;
  if(wantsDomEdit(question) || /^(?:please\s+)?(?:paint|animate|make|draw|put|spread|apply|cover|extend|fill|repeat|move|stretch)\b/i.test(question))return true;
  if(!/^\s*(?:(?:no|not|but|actually|instead|only|across|over|on|the|full|whole|entire)\b|i mean\b)/i.test(question))return false;
  return (Array.isArray(recent) ? recent : []).slice(-2).some(turn=>{
    try {
      const prior=JSON.parse(turn).priorAsk;
      return wantsDomEdit(prior) || Boolean(asksToAnnotateWeather(prior)) ||
        typeof prior==="string" && viewportTarget.test(prior);
    } catch { return false; }
  });
}
// Only take over arithmetic for a narrow, unambiguous two-date comparison.
const datedOperand=/\b(?:\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})\b/gi;
export function measuredHighComparison(question,today) {
  if(typeof question!=="string" || !/\b(?:compare|warmer|hotter|cooler|colder|difference)\b/i.test(question) ||
    !/\b(?:measured|observed|recorded|actual)\b/i.test(question) || !/\bhighs?\b/i.test(question) ||
    /\b(?:lows?|rain|snow|wind|humidity|precipitation|forecast|estimate|forecasted|estimated|plot|chart|by\s+hour)\b/i.test(question))return null;
  const readings=[...question.matchAll(datedOperand)].map(([day])=>resolveWeatherDate(day.replace(",","").replace(/\s+/g,"-"),today));
  return readings.length===2 && readings.every(day=>day && (!today || day<today)) && readings[0]!==readings[1] ? readings : null;
}

export function wantsForecastAdvice(question) {
  return typeof question==="string" && /\b(?:good|better|best|bad|too cold|too hot|should|would|when|what time|safe)\b/i.test(question) &&
    /\b(?:picnic|hike|hiking|outdoor|outside|umbrella|barbecue|bike ride|walk the dog)\b/i.test(question) &&
    /\b(?:today|tomorrow|tonight|weekend|forecast|rain|snow|wind|weather|this (?:morning|afternoon|evening))\b/i.test(question);
}

export function requestsWeatherEvidence(question) {
  if(typeof question!=="string" || /^(?:(?:please )?(?:show|open|display)(?: me)? )?(?:the )?(?:today|tomorrow|yesterday)(?:['’]s)? (?:forecast|weather)[.!?]*$/i.test(question.trim()))return false;
  return /\b(?:temperatures?|snow(?:fall|pack|y)?|rain(?:fall|y)?|winds?|windy|windier|gusts?|precipitation|forecasts?|weather|warmer|colder|coldest|warmest|hottest|wet(?:ter|test)?|dr(?:y|ier|iest))\b/i.test(question) &&
    /\b(?:today|tomorrow|tonight|yesterday|next|last|past|ago|recorded|observed|measured|how much|how many|what time|what day|on what date|our|here|we (?:had|got|get)|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b|\b\d{4}-\d\d-\d\d\b/i.test(question);
}

export function wantsAskWorkflow(question) {
  if (typeof question !== "string" || question.trimStart().startsWith("/")) return false;
  if(asksToAnnotateWeather(question) || wantsDomEdit(question) || measuredHighComparison(question) ||
     wantsForecastAdvice(question) || requestsWeatherEvidence(question)) return true;
  if(/^\s*(?:please )?(?:read|inspect|open|edit|write|create|draft|modify|update|list)\b/i.test(question) &&
     /\b(?:source code|source files?|project files?|script file|draft file|code file|checkout)\b/i.test(question)) return true;
  if(requestsPlot(question) && /\b(?:plus|alongside|as well as)\b/i.test(question)) return true;
  const independent = /\b(?:for each|for every|one by one|each of (?:those|the last)|for all of (?:them|those)|compare what you find)\b/i;
  const steps = /\b(?:then|after (?:that|you find)|using (?:those|the results)|next,?)\b/i;
  const outside = /\b(?:look up online|search (?:online|the web|the internet)|public sources|biograph(?:y|ies)|wikipedia|research|born|birthdays?)\b/i;
  return questionParts(question).length > 1 || (independent.test(question) && (steps.test(question) || outside.test(question))) ||
    (steps.test(question) && outside.test(question)) ||
    /^(?:research|investigate|do (?:some |a )?research)\s+/i.test(question);
}

const questionParts = text => text.trim().split(/(?:[?;]\s*(?:(?:and|then)\s+)?|\s+(?:and|then)\s+)(?=[“"]?(?:how (?:many|much|often)|what|when|which|where|find|show|look up|tell me)\b)/i)
  .map(part=>part.trim()).filter(Boolean);

/** An unambiguous batch can run with AI off; vague/mixed batches go to the planner. */
export function localAggregateBatch(question,today) {
  const parts=questionParts(question);
  if(parts.length<2 || parts.length>6 || !date(today)) return null;
  let inherited="";
  const requests=[];
  for(const raw of parts) {
    const period=weatherAggregatePeriod(raw,today);
    if (period && !period.window) return null;
    if (period?.window) inherited="/"+period.window;
    const phrase=period?.phrase ?? raw;
    const local=localWeatherStatistics(phrase,today);
    const path=local?.path && local.path.replace(/\/last-365-days$/,"") + inherited;
    const query=path && parseWeatherStatistics(path,today);
    if(!query?.aggregate || query.error) return null;
    const label = /^\/stats\/count\/snow\/gt\/0\//.test(path) ? "Snowfall days" :
      query.field==="snow" && query.operation==="sum" ? "Total snowfall" :
      query.groups.some(group=>group.some(criteria=>criteria.field==="clear")) ? "Clear days (estimate)" : query.title;
    requests.push({path,label});
  }
  return requests;
}

const fieldUnit = field => field === "high" || field === "low" || field === "midpoint" ? "°C" : field === "snow" ? "cm" :
  field === "wind" || field === "gust" ? "km/h" : "mm";
const measuredFields = ["high","low","windKmh","gustKmh","rainMm","precipitationMm","snowfallCm"];
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};

function toolRequest(raw, today, question) {
  const call=object(raw), args=object(call.args);
  if(call.tool==="dom-script" && typeof args.code==="string" && args.code.length<=6000)
    return {tool:call.tool,code:args.code,label:"Run live-tab JavaScript",key:args.code};
  if (call.tool==="inspect-ui" && ["grid","date","cell","result","readings"].includes(args.target) &&
    (args.date===undefined || args.date===null || date(args.date)) &&
    (args.offset===undefined || args.offset===null || Number.isInteger(args.offset)&&args.offset>=0&&args.offset<=150)) {
    const options={target:args.target,...(args.date ? {date:args.date} : {}),offset:args.offset ?? 0};
    return {tool:call.tool,options,label:"Inspect " + args.target + (args.date ? " · " + args.date : ""),key:JSON.stringify(options)};
  }
  if (call.tool==="annotate-ui") {
    const [annotation]=normalizeAskAnnotations([args]);
    if (!annotation) return null;
    return {tool:call.tool,annotation,label:annotation.effect + " · " + annotation.target +
      (annotation.date ? " · " + annotation.date : "") + (Number.isInteger(annotation.lead) ? " · " + annotation.lead + "d" : ""),key:JSON.stringify(annotation)};
  }
  const place=groundedAskLocation(args.place,question);
  if (call.tool!=="web-search" && place!==null && !askLocationPrefix(place)) return null;
  const qualified = place ? " · " + place : "";
  if (call.tool==="weather-summary") {
    if (typeof args.path!=="string" || args.path.length>400) return null;
    const query=parseWeatherStatistics(args.path,today);
    if (!query?.aggregate || query.error) return null;
    return { tool:call.tool, label:query.title + qualified, key:args.path + qualified, path:args.path, query, place };
  }
  if (call.tool==="weather-day") {
    if (!date(args.date) || args.date<"1940-01-01" ||
        !(args.source==="forecast" && args.date>=today && Date.parse(args.date)-Date.parse(today)<=15*86_400_000 ||
          args.source==="observed" && args.date<=today || args.source==="estimate" && args.date<today)) return null;
    return { tool:call.tool, label:args.date + (args.source==="forecast" ? " · Forecast" : args.source==="estimate" ? " · Estimates" : " · Station readings") + qualified,
      key:args.source + "/" + args.date + qualified, date:args.date, source:args.source, place,
      ...(args.source==="observed" ? {path:"/"+args.date+"/day-overview/actual"} : args.source==="forecast" ? {path:"/"+args.date+"/day-overview/latest"} : {}),
    };
  }
  if (call.tool==="web-search") {
    if (typeof args.query!=="string" || args.query.length>120 || privateText.test(args.query) ||
        /\b(?:private (?:records?|photos?|accounts?|addresses?)|home address|phone number|school address)\b/i.test(args.query)) return null;
    const query=tidy(args.query,120);
    if (query.length<3) return null;
    return {tool:call.tool, query, key:query.toLowerCase(), label:query};
  }
  return null;
}

function forecastToolHours(date,dayHours,liveHours) {
  const byClock=new Map();
  const finite=value=>Number.isFinite(value) ? Number(value.toFixed(2)) : null;
  const add=(sample,preferPrecipitation=false)=>{
    if(typeof sample?.time!=="string" || !sample.time.startsWith(date+"T") ||
       !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)?$/.test(sample.time))return;
    const key=sample.time.slice(0,16);
    const values=["temperature","rainMm","snowfallCm","windKmh","gustKmh"].map(field=>finite(sample[field]));
    const row=byClock.get(key);
    const result=[key,tidy(sample.condition,22)||row?.[1]||"",...values.map((value,i)=>
      preferPrecipitation && (i===1 || i===2) ? value ?? row?.[i+2] ?? null : row?.[i+2] ?? value)];
    if(result[1] || result.slice(2).some(value=>value!==null))byClock.set(key,result);
  };
  // The wide forecast stores timestamped records, including gusts. The
  // daily detail stores indexed tuples, with rain and snow aligned to each
  // hour's start. The tuples don't have a gust field (index 4 is fog).
  for(const sample of Array.isArray(liveHours) ? liveHours : [])add(sample);
  for(const [i,sample] of (Array.isArray(dayHours) ? dayHours : []).slice(0,25).entries()){
    if(Array.isArray(sample)){
      if(i>=24)continue;
      const [temperature,rainMm,snowfallCm,windKmh]=sample;
      add({time:date+"T"+String(i).padStart(2,"0")+":00",temperature,rainMm,snowfallCm,windKmh},true);
    }else add(sample);
  }
  return [...byClock.values()].sort((a,b)=>a[0].localeCompare(b[0])).slice(0,25);
}

async function executeTool(call,{read,publicSearch,resolvePlace,ui,evidence=[],signal,forecastReads=new Map(),today}) {
  if(call.tool==="dom-script"){
    if(!ui?.script)return {result:{status:"unavailable"}};
    const result=await ui.script(call.code,signal);
    return {result:{status:result?.status==="complete" ? "found" : "unavailable",
      changed:Number.isInteger(result?.changed)?result.changed:0,viewportChanges:Number.isInteger(result?.viewportChanges)?result.viewportChanges:0,...(result?.value!==undefined ? {value:result.value} : {}),
      ...(result?.error ? {reason:tidy(result.error,100)} : {})}};
  }
  if (call.tool==="inspect-ui") {
    if(!ui?.inspect) return {result:{status:"unavailable",reason:"The weather card isn’t open."}};
    const snapshot=ui.inspect(call.options);
    return {result:{status:snapshot?.targets?.includes(call.options.target) ? "found" : "missing",snapshot}};
  }
  if (call.tool==="annotate-ui") {
    if(!ui?.apply) return {result:{status:"unavailable"}};
    const annotation=call.annotation;
    const inspected=evidence.some(item=>{
      if(item.tool!=="inspect-ui" || item.result?.status!=="found") return false;
      const snapshot=item.result.snapshot;
      if(annotation.target==="cell") return snapshot.cells?.some(cell=>cell.date===annotation.date && cell.lead===annotation.lead);
      if(annotation.target==="date") return snapshot.dates?.includes(annotation.date);
      return snapshot.targets?.includes(annotation.target);
    });
    if(!inspected) return {result:{status:"missing",reason:"Inspect that exact target before applying a visual effect."}};
    const applied=ui.apply(annotation);
    return {result:{status:applied ? "found" : "missing",applied:Boolean(applied),annotation}};
  }
  let scope;
  if (call.place) {
    if (!resolvePlace) return {result:{status:"unavailable",reason:"Choose a place before querying it."}};
    try { scope=await resolvePlace(call.place); }
    catch (error) {
      signal.throwIfAborted();
      return {result:{status:"unavailable",reason:tidy(error?.message,130),place:call.place}};
    }
    read=scope.read;
  }
  const region=scope ? {place:scope.label} : {};
  const prefix=scope?.prefix;
  if (call.tool==="weather-summary") {
    const {operation,field,groups,estimate,from,until,rankYears,snowYear,winterSeries,winterMetric,rollingDays,preferObserved,monthOfYear}=call.query;
    const lookup=estimate=>read("homePastWeather",{dailyAggregate:JSON.stringify({operation,field,groups,estimate,from,until,rankYears,snowYear,winterSeries,rollingDays,monthOfYear})},signal);
    let raw=await lookup(estimate).catch(()=>null), estimated=estimate;
    signal.throwIfAborted();
    if(rollingDays && preferObserved && !estimate && (!date(raw?.dailyAggregate?.spell?.date) || raw.dailyAggregate.comparable<raw.dailyAggregate.days*.8)) {
      const fallback=await lookup(true).catch(()=>null);
      signal.throwIfAborted();
      if(date(fallback?.dailyAggregate?.spell?.date) && (!date(raw?.dailyAggregate?.spell?.date) || fallback.dailyAggregate.comparable>raw.dailyAggregate.comparable)) {
        raw=fallback;
        estimated=true;
      }
    }
    const p=object(raw?.dailyAggregate);
    if (!Number.isInteger(p.comparable) || !Number.isInteger(p.days))
      return { result:{status:"unavailable",reason:tidy(raw?.aggregateUnavailable,150)} };
    const monthly=monthOfYear ? monthlyWeatherEvidence(call.query,p,estimated) : null;
    return { prefix, result:{ ...region,...(monthly ? {monthly} : {}),status:Number.isFinite(p.value) ? "found" : "missing", operation, field,
      ...(winterSeries && Array.isArray(p.winterRows) ? {periodBasis:snowYear ? "August 1 to July 31" : "December to February",
        periodColumns:["startYear","days","comparable",...(winterMetric!=="totals" ? ["snowDays"] : []),...(winterMetric!=="days" ? ["snowCm"] : [])],
        periods:p.winterRows.slice(0,80).map(row=>[Number(row.from?.slice(0,4)),row.days,row.comparable,
          ...(winterMetric!=="totals" ? [row.snowDays] : []),...(winterMetric!=="days" ? [row.snowCm===null ? null : Number(row.snowCm?.toFixed(2))] : [])])} : {}),
      value:Number.isFinite(p.value) ? p.value : null, unit:operation==="count" ? "days" : fieldUnit(field),
      ...(date(p.date) ? {date:p.date} : {}), from, until, comparable:p.comparable, days:p.days,
      ...(rankYears && Number.isInteger(p.annual?.year) && {year:p.annual.year,...(snowYear ? {yearBasis:"August 1 to July 31; year is the starting year"} : {}),tiedYears:p.annual.ties}),
      ...(rollingDays && date(p.spell?.start) && date(p.spell?.end) ? {span:rollingDays,measure:call.query.measure,start:p.spell.start,end:p.spell.end,peak:p.spell.peak} : {}),
      ...(rollingDays && date(p.alternative?.start) && date(p.alternative?.end) && Number.isFinite(p.alternative.value)
        ? {alternative:{span:p.alternative.span,start:p.alternative.start,end:p.alternative.end,value:p.alternative.value}} : {}),
      unfilled:Number.isInteger(p.unfilled) ? p.unfilled : 0, source:estimated ? "historical estimates" : "station measurements",
    }};
  }
  if (call.tool==="weather-day") {
    const forecast=call.source==="forecast";
    let raw;
    if(forecast){
      if(!forecastReads.has(read))forecastReads.set(read,Promise.resolve().then(()=>read("homeForecast",{},signal)).catch(error=>{
        forecastReads.delete(read);
        throw error;
      }));
      raw=await forecastReads.get(read);
    } else raw=await read("homePastWeather",{end:call.date,count:1,searchDetails:"1",
      observationSource:call.source==="estimate" ? "era5" : "station",...(call.date===today ? {todayObserved:"1"} : {})},signal);
    const hit=(Array.isArray(raw?.days) ? raw.days : []).find(row=>row?.date===call.date &&
      (forecast ? !["estimate","station","missing","loading"].includes(row.kind) : row.kind===(call.source==="estimate" ? "estimate" : "station")));
    const values=Object.fromEntries(measuredFields.flatMap(field=>Number.isFinite(hit?.[field]) ? [[field,hit[field]]] : []));
    const hours=forecast ? forecastToolHours(call.date,hit?.hourly,raw?.hours) : [];
    return { prefix,result:{...region,status:hit && (Object.keys(values).length || hit.condition || hours.length) ? "found" : "missing",
      date:call.date,source:tidy(hit?.source ?? (forecast ? raw?.source : ""),120),kind:call.source,condition:tidy(hit?.condition,32), ...values,
      ...(forecast ? {stale:raw?.stale===true} : {}),
      ...(hours.length ? {hourColumns:["time","condition","temperatureC","rainMm","snowfallCm","windKmh","gustKmh"],hours} : {}),
    }};
  }
  const raw=await publicSearch(call.query,signal);
  if(raw?.status!=="ready") return {result:{status:"unavailable"}};
  const sources=(Array.isArray(raw.results) ? raw.results : []).slice(0,4).flatMap(hit=>{
    const url=webCitationLink(hit?.url), title=tidy(hit?.title,110);
    return url && title ? [{url,title,source:tidy(hit.source,45),kind:tidy(hit.kind,35),snippet:tidy(hit.description,225)}] : [];
  });
  return {result:{status:sources.length ? "found" : "missing",query:call.query,
    hits:sources.map(({title,source,kind,snippet})=>({title,source,kind,snippet}))}, sources};
}

const reportedTemperature = (value, unit) => Number.isFinite(value)
  ? new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(unit==="f" ? value*9/5+32 : value) + (unit==="f" ? "°F" : "°C") : "";

function resultTile(call,result,temperatureUnit) {
  if(!call || !["weather-summary","weather-day"].includes(call.tool)) return null;
  const query=call.query;
  const field=query?.field ?? query?.groups?.[0]?.[0]?.field;
  const displayUnit=query?.output;
  const original=call.tool==="weather-day" ? result.high : result.value;
  let value=original;
  let unit=result.unit ?? (call.tool==="weather-day" ? "°C" : "");
  const temperatureDisplayUnit=temperatureUnit ?? displayUnit;
  if (unit==="°C" && temperatureDisplayUnit==="f" && query?.operation!=="count") { value=original*9/5+32;unit="°F"; }
  if (displayUnit==="in" && query?.operation!=="count") { value=original*(field==="snow" ? 10 : 1)/25.4;unit="in"; }
  if (displayUnit==="mph" && query?.operation!=="count") { value=original/1.609344;unit="mph"; }
  if (unit==="days" && value===1) unit="day";
  const available=result.status==="found" && Number.isFinite(original);
  const figures=available ? new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(value) : "—";
  return {
    ...(result.monthly ? {monthly:result.monthly} : {}),
    label:result.year ? result.year + " · " + query.title : query?.title ?? (result.place || call.label),
    value:figures,rawValue:available ? value : null,unit:available ? unit : "",date:result.date,from:result.start ?? result.from,until:result.end ?? result.until,
    note:available && result.days && result.comparable<result.days ? result.comparable+"/"+result.days+" days covered" : available ? "" : "No comparable reading",
    source: call.source==="forecast" ? (result.stale ? "Saved forecast" : "Forecast") : query?.estimate || result.source==="historical estimates" || call.source==="estimate" ? "Historical estimate" : "Station records",
    effect:field==="snow" ? "snow" : field==="rain" ? "rain" : field==="wind" || field==="gust" ? "wind" : field==="clear" ? "clear" : "",
    ...(call.path ? {path:call.path} : {}),...(result.place ? {location:result.place} : {}),
  };
}

function verifiedTemperatureComparison(days,evidence,steps,unit) {
  const picked=days.map(day=>evidence.find(row=>row.tool==="weather-day" && row.result?.date===day &&
    row.result?.kind==="observed" && !row.result.place));
  const values=picked.map(row=>row?.result.status==="found" && Number.isFinite(row.result.high) ? row.result.high : null);
  const titles=days.map(day=>new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"})
    .format(new Date(day+"T00:00:00Z")));
  const tiles=picked.filter((row,i)=>row && values[i]!==null).map(row=>steps.find(step=>step.id===row.id)?.tile).filter(Boolean);
  const fact=(value,index)=>titles[index]+": "+reportedTemperature(value,unit);
  if(values.includes(null)){
    const available=values.flatMap((value,index)=>value===null ? [] : [fact(value,index)]).join("; ");
    const missing=titles.filter((_,index)=>values[index]===null).join(" and ");
    return {message:(available ? available+". " : "")+"I couldn’t verify a measured high for "+missing+", so I can’t compare the two dates.",
      checked:picked.every(Boolean),steps,sources:[],tiles};
  }
  const delta=(values[1]-values[0])*(unit==="f" ? 1.8 : 1);
  const amount=new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format(Math.abs(delta));
  const comparison=Number(amount)===0 ? "The measured highs were the same to the displayed precision."
    : titles[delta>0 ? 1 : 0]+" was warmer by "+amount+(unit==="f" ? "°F." : "°C.");
  return {message:fact(values[0],0)+"; "+fact(values[1],1)+". "+comparison,checked:true,steps,sources:[],tiles};
}

function checkedWeatherFallback(question,evidence,steps,unit) {
  const found=evidence.filter(row=>["weather-day","weather-summary"].includes(row.tool) && row.result?.status==="found");
  if(!found.length) return null;
  const requestedTime=/\b(?:at|around)\s+(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?m\.?/i.exec(question);
  const requestedHour=requestedTime && Number(requestedTime[1])>=1 && Number(requestedTime[1])<=12
    ? (Number(requestedTime[1])%12 + (requestedTime[3].toLowerCase()==="p" ? 12 : 0)) : null;
  const requestedMinute=Number(requestedTime?.[2] ?? 0);
  const number=value=>new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format(value);
  const tiles=found.slice(0,6).map(row=>steps.find(step=>step.id===row.id)?.tile).filter(Boolean);
  const lines=found.slice(0,6).map(row=>{
    const value=row.result;
    if(row.tool==="weather-summary"){
      const tile=steps.find(step=>step.id===row.id)?.tile;
      return tile ? tile.label+": "+tile.value+" "+tile.unit+" ("+value.comparable+"/"+value.days+" days covered)." : "";
    }
    const stamp=requestedHour===null ? null : "T"+String(requestedHour).padStart(2,"0")+":"+String(requestedMinute).padStart(2,"0");
    // UTC values need a location-specific conversion. Don't present them as local clock times.
    const hour=stamp && value.hours?.find(row=>row[0].startsWith(value.date+stamp) && !row[0].endsWith("Z"));
    const label=value.kind==="forecast" ? (value.stale ? "Saved forecast" : "Forecast") : value.kind==="estimate" ? "Historical estimate" : "Station readings";
    if(hour){
      const [,condition,temperature,rain,snow,wind]=hour;
      const readings=[reportedTemperature(temperature,unit),condition,
        Number.isFinite(wind) ? (unit==="f" ? number(wind/1.609344)+" mph wind" : number(wind)+" km/h wind") : "",
        Number.isFinite(rain) ? (unit==="f" ? number(rain/25.4)+" in rain" : number(rain)+" mm rain") : "",
        Number.isFinite(snow) ? (unit==="f" ? number(snow/2.54)+" in snow" : number(snow)+" cm snow") : ""].filter(Boolean);
      if(readings.length) return value.date+" at "+(requestedHour%12||12)+":"+String(requestedMinute).padStart(2,"0")+
        (requestedHour<12 ? " a.m." : " p.m.")+" ("+label+"): "+readings.join(", ")+".";
    }
    const readings=[Number.isFinite(value.high) ? reportedTemperature(value.high,unit)+" high" : "",
      Number.isFinite(value.low) ? reportedTemperature(value.low,unit)+" low" : "",value.condition].filter(Boolean);
    return value.date+" ("+label+(stamp ? ", daily values only" : "")+"): "+(readings.join(", ") || "see the weather card")+".";
  }).filter(Boolean);
  return lines.length ? {message:lines.length===1 ? lines[0]+" Groq couldn’t finish its summary." : "Groq couldn’t finish the comparison. The checked values are in the plan.",
    detail:lines.length>1 ? lines.join("\n") : "",steps,sources:[],tiles} : null;
}

const firstFinish = (decision,steps) => {
  let message=cleanAskLanguage(decision.message).trim().slice(0,3600);
  if(!message) return null;
  let detail=cleanAskLanguage(decision.detail).trim().slice(0,2700);
  if(message.length>1150) {
    if(!detail)detail=message;
    const paragraphs=message.split(/\r?\n\s*\r?\n/);
    const visible=paragraphs.reduce((out,part)=>
      out===null || out.length+part.length>1050 ? out : out+(out?"\n\n":"")+part,"");
    message=visible || message.slice(0,1045).replace(/\s+\S*$/,"")+"…";
  }
  if (steps.length && !steps.some(step=>step.status==="found"))
    return {message:"None of the lookups found enough information to answer. The plan shows what was checked.",steps,sources:[]};
  const cited = new Set((Array.isArray(decision.citations) ? decision.citations : []).slice(0,24));
  if (!steps.some(step=>step.status==="found" && cited.has(step.id)))
    return {message:"The model didn’t tie its answer to a result. The plan shows what was checked.",steps,sources:[]};
  const seen = new Set();
  const sources = steps.filter(step=>cited.has(step.id)).flatMap(step=>step.sources ?? []).filter(source=>{
    if(seen.has(source.url)) return false;
    seen.add(source.url);
    return true;
  }).slice(0,14).map(({url,title,source})=>({url,title,source}));
  if(steps.some(step=>step.tool==="web-search" && step.status==="found") && !sources.length)
    return {message:"The model didn’t cite a public source for its answer. You can review the sources it found in the plan.",steps,sources};
  const changedCard = steps.some(step=>step.tool==="annotate-ui" && step.status==="found");
  const picked=Array.isArray(decision.presentation) ? new Set(decision.presentation.slice(0,6)) : null;
  const contenders=steps.filter(step=>step.tile && step.status==="found");
  const tiles=(picked ? [...picked].map(id=>contenders.find(step=>step.id===id)).filter(Boolean) : changedCard ? [] : contenders)
    .slice(0,6).map(step=>step.tile);
  return {message,steps,sources,tiles,detail:changedCard && !tiles.length ? "" : detail};
};

function compactEvidence(evidence,times=[]) {
  // Cap source excerpts, not the number of observations retained, so a late
  // planner turn still sees dates and conclusions from the beginning.
  let rows = times.length ? evidence.map(row=>Array.isArray(row.result?.hours) ?
    {...row,result:{...row.result,hours:row.result.hours.filter(sample=>times.includes(sample[0].slice(11,16)))}} : row) : [...evidence];
  for (const [hits,length] of [[3,160],[2,100],[1,65],[1,0]]) {
    if (JSON.stringify(rows).length<=12_000) break;
    rows=rows.map(row=>Array.isArray(row.result?.hits) ? {
      ...row,result:{...row.result,hits:row.result.hits.slice(0,hits).map(hit=>({...hit,snippet:hit.snippet.slice(0,length)}))},
    } : row);
  }
  return rows;
}

function foundHours(result,times,unit) {
  return times.flatMap(time=>{
    const item=result.hours?.find(row=>row[0].slice(11,16)===time);
    if(!item)return [];
    const [, ,temp,rain,snow,wind,gust]=item;
    const n=v=>new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(v);
    const speed=v=>unit==="f" ? n(v/1.609344)+" mph" : n(v)+" km/h";
    const amount=(v,scale,suffix)=>{const x=v/scale;return (x>0 && x<0.005 ? "<0.01" : n(x))+suffix;};
    const bits=[
      Number.isFinite(temp) ? reportedTemperature(temp,unit) : "",
      Number.isFinite(rain) ? (unit==="f" ? amount(rain,25.4," in") : amount(rain,1," mm"))+" rain" : "",
      Number.isFinite(snow) ? (unit==="f" ? amount(snow,2.54," in") : amount(snow,1," cm"))+" snow" : "",
      Number.isFinite(gust) ? "gusts "+speed(gust) : Number.isFinite(wind) ? "wind "+speed(wind) : "",
    ].filter(Boolean);
    return bits.length ? [time+" · "+bits.join(" · ")] : [];
  });
}

function summarizePlannedHours(goal,dates,times,evidence,steps,temperatureUnit,question) {
  const formatDay=new Intl.DateTimeFormat("en-US",{timeZone:"UTC",weekday:"long",month:"short",day:"numeric"});
  const formatTime=new Intl.DateTimeFormat("en-US",{timeZone:"UTC",hour:"numeric",minute:"2-digit"});
  const fields={lowest_gusts:[[6,1]],least_precipitation:[[3,1],[4,1]],dry_and_calm:[[3,1],[4,1],[6,1]],warmest:[[2,-1]],coolest:[[2,1]],show_readings:[]};
  const criteria=fields[goal];
  if(!criteria||!dates.length||!times.length)return null;
  const lines=[],tiles=[];
  const decimal=new Intl.NumberFormat(undefined,{maximumFractionDigits:2});
  for(const time of times){
    const choices=dates.map(date=>{
      const data=evidence.find(row=>row.tool==="weather-day" && row.result.kind==="forecast" && row.result.date===date && row.result.status==="found")?.result;
      return {date,data,row:data?.hours?.find(hour=>hour[0].slice(11,16)===time)};
    });
    if(choices.some(x=>!x.row))return null;
    const label=hour=>formatTime.format(new Date("2000-01-01T"+hour+"Z"));
    const day=date=>formatDay.format(new Date(date+"T00:00:00Z"));
    if(criteria.length){
      const complete=choices.every(choice=>criteria.every(([index])=>Number.isFinite(choice.row[index])));
      if(!complete)lines.push("Some of the "+label(time)+" readings needed to rank the days are missing.");
      else{
        const value=(choice,i)=>{
          const raw=choice.row[i];
          const shown=temperatureUnit==="f" ? (i===2 ? raw*1.8+32 : i===3 ? raw/25.4 : i===4 ? raw/2.54 : i===6 ? raw/1.609344 : raw) : raw;
          if((i===3 || i===4) && shown>0 && shown<0.005)return 0.005; // same category shown as <0.01
          return Math.round(shown*100)/100;
        };
        const best=choices.filter(a=>choices.every(b=>criteria.every(([i,sign])=>sign*value(a,i)<=sign*value(b,i))));
        if(best.length===1){
          const winner=best[0];
          const lowerGust=choices.some(item=>value(item,6)>value(winner,6));
          const why={lowest_gusts:"has the lower gusts",least_precipitation:"has less forecast precipitation",
            dry_and_calm:lowerGust ? "has lower gusts without more rain or snow" : "has less forecast rain or snow without higher gusts",
            warmest:"is warmer",coolest:"is cooler"}[goal];
          lines.push(day(winner.date)+" "+why+" at "+label(time)+".");
        }else if(best.length===choices.length){
          const calm=goal==="least_precipitation" && /\b(?:wind|windy|gusts?)\b/i.test(question) && choices.every(x=>Number.isFinite(x.row[6])) ?
            choices.filter(a=>choices.every(b=>value(a,6)<=value(b,6))) : [];
          lines.push(calm.length===1 ? "Rain and snow are tied at "+label(time)+". "+day(calm[0].date)+" has the lower gusts." :
            "The forecasts tie on the requested factors at "+label(time)+".");
        }
        else if(best.length>1)lines.push(best.map(item=>day(item.date)).join(" and ")+" tie on the requested factors at "+label(time)+".");
        else lines.push("Neither day is better on every requested factor at "+label(time)+".");
      }
    }
    for(const choice of choices){
      const readings=foundHours(choice.data,[time],temperatureUnit)[0]?.split(" · ").slice(1).join(", ");
      const missing=[2,3,4,6].flatMap((index,i)=>Number.isFinite(choice.row[index]) ? [] : [["temperature","rain","snow","gusts"][i]]);
      lines.push(day(choice.date)+", "+label(time)+": "+(readings || "no hourly values")+(missing.length ? "; missing "+missing.join(", ") : "")+".");
      if (tiles.length >= 6) continue;
      const [, ,temp,rain,snow, ,gust]=choice.row;
      const imperial=temperatureUnit==="f";
      const metric=goal==="least_precipitation" && Number.isFinite(rain) ? "rain" :
        ["lowest_gusts","dry_and_calm"].includes(goal) && Number.isFinite(gust) ? "gusts" : "temperature";
      const raw=metric==="gusts" ? (imperial ? gust/1.609344 : gust) :
        metric==="rain" ? (imperial ? rain/25.4 : rain) : imperial ? temp*1.8+32 : temp;
      if (!Number.isFinite(raw)) continue;
      const unit=metric==="gusts" ? (imperial ? "mph" : "km/h") :
        metric==="rain" ? (imperial ? "in" : "mm") : imperial ? "°F" : "°C";
      const amount=(value,scale,suffix)=>((value/scale)>0 && (value/scale)<0.005 ? "<0.01" : decimal.format(value/scale))+" "+suffix;
      const notes=[
        metric!=="temperature" && Number.isFinite(temp) && reportedTemperature(temp,temperatureUnit),
        metric!=="rain" && Number.isFinite(rain) && amount(rain,imperial ? 25.4 : 1,imperial ? "in" : "mm")+" rain",
        Number.isFinite(snow) && amount(snow,imperial ? 2.54 : 1,imperial ? "in" : "cm")+" snow",
        metric!=="gusts" && Number.isFinite(gust) && "gusts "+decimal.format(imperial ? gust/1.609344 : gust)+" "+(imperial ? "mph" : "km/h"),
      ].filter(Boolean);
      tiles.push({label:label(time)+" · "+metric,value:metric==="rain" && raw>0 && raw<0.005 ? "<0.01" : decimal.format(raw),
        unit,note:notes.join(" · "),date:choice.date,source:choice.data.stale ? "Saved forecast" : "Forecast",
        effect:metric==="rain" ? "rain" : metric==="gusts" ? "wind" : "",
        card:{view:"forecast",date:choice.date}});
    }
  }
  return {message:lines.join("\n\n"),steps,sources:[],tiles,comparison:true};
}

const initialIssues = new Map([
  ["workflow-input","Couldn’t prepare the date or weather context for Groq."],
  ["plan-object","Groq didn’t return a weather plan object."],
  ["provider-decision","Groq couldn’t generate a valid call to a weather tool."],
  ["function-envelope","Groq did not send a complete weather tool call."],
  ["action","Groq’s plan didn’t specify a supported action."],
  ["calls","Groq’s plan didn’t contain a valid list of weather checks."],
  ["tool-name","Groq chose an unavailable tool."],
  ["tool-arguments","Groq chose a tool but sent invalid weather filters."],
  ["tool-shape","Groq’s plan mixed weather checks and answer fields."],
  ["answer-shape","Groq returned an answer that couldn’t be checked against the weather results."],
]);
/** Each decision sees the previous tool results. No model-supplied code or endpoint is executed. */
export async function executeAskWorkflow({
  question,today,selected,recent,temperatureUnit="f",clarified=false,model,decide,read,publicSearch,locate,ui,signal,onProgress,maxRounds=25,maxTools=36,
}) {
  const steps=[], evidence=[], visited=new Set(), places=new Map(), forecastReads=new Map();
  // A user-requested temperature unit applies to this turn without changing their settings.
  if (/\b(?:celsius|centigrade|in\s+°?c)\b|°c\b/i.test(question)) temperatureUnit="c";
  if (/\b(?:fahrenheit|in\s+°?f)\b|°f\b/i.test(question)) temperatureUnit="f";
  const resolvePlace = locate ? name => {
    if(!places.has(name)) places.set(name,Promise.resolve().then(()=>locate(name,signal)));
    return places.get(name);
  } : null;
  const comparison=measuredHighComparison(question,today);
  const forecastDates=explicitForecastWeekdays(question,today);
  const times=requestedClockTimes(question);
  const localForecastComparison=forecastDates.length>1 && /\b(?:here|near me|current location)\b/i.test(question) &&
    !/\b(?:where|in each (?:city|town|place)|historical|observed|recorded|archive|online|web|another city)\b/i.test(question);
  const hasForecastDates=(citations) => forecastDates.every(day => evidence.some(row=>row.tool==="weather-day" &&
    row.result?.kind==="forecast" && row.result.date===day && row.result.status==="found" &&
    times.every(time=>row.result.hours?.some(hour=>hour[0].slice(11,16)===time)) &&
    (citations===undefined || citations.includes(row.id))));
  const missingDatesMessage=()=> "I couldn’t verify forecasts for all of the days requested ("+forecastDates.join(", ")+").";
  const viewportEdit=wantsViewportEdit(question,recent);
  const annotationRequest=viewportEdit ? null : asksToAnnotateWeather(question), domRequest=viewportEdit || wantsDomEdit(question);
  const modifiedDom=()=>steps.some(step=>step.tool==="dom-script" && step.status==="found" &&
    (viewportEdit ? step.viewportChanges>0 : step.changes>0));
  const marked=()=>steps.some(step=>step.status==="found" && step.annotation &&
    (!annotationRequest?.effect || step.annotation.effect===annotationRequest.effect));
  let toolCalls=0, feedback, forceFinish=false, evidenceRepairs=0, planRepairs=0, annotationRepairs=0, dateRepairs=0;
  for(let round=0;round<maxRounds;round++) {
    signal.throwIfAborted();
    let envelope, fault;
    try {
      envelope=await decide({question,today,selected,model,temperatureUnit,...(recent?.length ? {recent:recent.slice(-3)} : {}),
        allowCloud:true,evidence:compactEvidence(evidence,localForecastComparison ? times : []),...(forceFinish ? {finishOnly:true} : {}),...(feedback ? {feedback} : {})},signal);
    } catch(error) {
      signal.throwIfAborted();
      fault=error;
    }
    feedback=undefined;
    signal.throwIfAborted();
    if(envelope?.issue==="workflow-input") return {message:initialIssues.get("workflow-input"),steps,sources:[]};
    if((envelope?.status==="invalid" || fault?.askStatusCode===422 || fault?.rejectedReply) &&
      planRepairs++<2 && round+1<maxRounds) {
      feedback="repair-tool-decision";
      continue;
    }
    if(fault){
      if(comparison && steps.length) return verifiedTemperatureComparison(comparison,evidence,steps,temperatureUnit);
      if(fault.askStatusCode===429 && !annotationRequest && !domRequest){
        if(!hasForecastDates())return {message:"Groq hit its rate limit. "+missingDatesMessage(),steps,sources:[]};
        const checked=checkedWeatherFallback(question,evidence,steps,temperatureUnit);
        if(checked) return checked;
      }
      const reason=initialIssues.get(fault.issue);
      if(reason) return {message:reason,steps,sources:[]};
      throw fault;
    }
    if(envelope?.status!=="ready" && comparison && steps.length)
      return verifiedTemperatureComparison(comparison,evidence,steps,temperatureUnit);
    if(envelope?.status!=="ready") return {message:steps.length
      ? "The model stopped before it could finish. The completed steps are still available."
      : initialIssues.get(envelope?.issue) ?? "This model couldn’t start a research workflow.",steps,sources:[]};
    planRepairs=0;
    const decision=object(envelope.decision);
    if(decision.action==="finish") {
      if(!annotationRequest && !domRequest && !hasForecastDates(decision.citations ?? [])){
        if(dateRepairs++<1 && round+1<maxRounds){forceFinish=false;feedback=hasForecastDates() ? "cite-a-result" : "check-requested-dates";continue;}
        return {message:missingDatesMessage(),steps,sources:[]};
      }
      if(comparison && !domRequest && !annotationRequest){
        const result=verifiedTemperatureComparison(comparison,evidence,steps,temperatureUnit);
        if(!result.checked && evidenceRepairs++<2 && round+1<maxRounds){feedback="check-compared-dates";continue;}
        return result;
      }
      if(domRequest && !modifiedDom()){
        if(annotationRepairs++<2 && round+1<maxRounds){feedback="apply-dom-change";continue;}
        return {message:"I didn’t make a change to the visible tab. The plan shows what was tried.",steps,sources:[]};
      }
      if(annotationRequest && !marked()) {
        if(annotationRepairs++<2 && round+1<maxRounds) {
          feedback="apply-visible-annotation";
          continue;
        }
        return {message:"I couldn’t apply the requested mark to the visible weather card. The plan shows what I checked.",steps,sources:[]};
      }
      // Research must not silently downgrade into an unsupported text answer.
      const hits=steps.filter(step=>step.status==="found");
      if(!hits.length && steps.length && requestsWeatherEvidence(question) && !annotationRequest && !domRequest){
        return {message:"I couldn’t verify that from the weather data I could access.",steps,sources:[]};
      }
      const missingCitation=hits.length && !hits.some(step=>decision.citations?.includes(step.id));
      if ((!steps.length || missingCitation) && evidenceRepairs++<2 && round+1<maxRounds) {
        feedback=!steps.length ? "run-a-tool" : "cite-a-result";
        continue;
      }
      if(!steps.length || missingCitation) return {
        message:!steps.length ? "The model didn’t check a source for that answer." : "The model didn’t tie its answer to a result. The plan shows what was checked.",
        steps,sources:[],
      };
      const computed=decision.comparison && localForecastComparison ? summarizePlannedHours(decision.comparison,forecastDates,times,evidence,steps,temperatureUnit,question) : null;
      if(decision.comparison && !computed)return {message:"I couldn’t verify all the hourly readings needed for that comparison.",steps,sources:[]};
      if(computed)return computed;
      const result=firstFinish(decision,steps) ?? {message:"The model didn’t return a usable answer. See the completed steps.",steps,sources:[]};
      const estimateMissing=evidence.some(row=>row.result.status==="missing" &&
        (row.result.kind==="observed" || row.result.source==="station measurements"));
      const clarification=shouldAskClarification(decision.clarification,question,{answered:clarified,estimateMissing,placeKnown:true});
      return {...result,...(clarification ? {clarification} : {})};
    }
    let calls=decision.action==="tools" && Array.isArray(decision.calls) ? decision.calls.slice(0,6) :
      decision.action==="tool" ? [decision] : [];
    const archiveBatch = !steps.length && validArchiveBatch(calls,decision.archivePreference,today);
    if(!calls.length) return {message:"The model didn’t choose a supported next step.",steps,sources:[]};
    // Once the model selects the forecast tool at the current location, cover
    // the other explicit dates in the same fetch batch instead of spending
    // another model turn merely asking for the same tool on each date.
    const dateCalls=calls.filter(raw=>raw.tool==="weather-day" && raw.args?.source==="forecast" && !raw.args?.place && forecastDates.includes(raw.args?.date));
    const mayBatch=localForecastComparison && dateCalls.length===calls.length;
    if(mayBatch){
      calls=forecastDates.filter(day=>!visited.has("weather-day\nforecast/"+day)).map(day=>({
        tool:"weather-day",args:{date:day,source:"forecast"},
      }));
      if(!calls.length){forceFinish=true;continue;}
    }
    for(let offset=0;offset<calls.length && toolCalls<maxTools;offset+=3) {
      const pending=calls.slice(offset,offset+3).slice(0,maxTools-toolCalls).map(raw=>{
        const call=toolRequest(raw,today,question);
        const id="s"+(++toolCalls);
        if(!call) return {id,call:null,status:"blocked"};
        const key=call.tool+"\n"+call.key;
        if(visited.has(key)) return {id,call,status:"already-checked"};
        visited.add(key);
        return {id,call,status:"pending"};
      });
      onProgress?.({steps,active:pending.map(step=>step.call?.label ?? "Unsupported step"),running:pending.map(step=>({
        id:step.id,tool:step.call?.tool ?? "blocked",label:step.call?.label ?? "Unsupported step",status:"running",
        ...(step.call?.path ? {path:step.call.path} : {}),
      }))});
      const output=await Promise.all(pending.map(async job=>{
        if(job.status!=="pending") return {result:{status:job.status}};
        try { return await executeTool(job.call,{read,publicSearch,resolvePlace,ui,evidence,signal,forecastReads,today}); }
        catch { signal.throwIfAborted();return {result:{status:"unavailable"}}; }
      }));
      signal.throwIfAborted();
      for(const [i, job] of pending.entries()) {
        const {result,sources,prefix}=output[i];
        const tool=job.call?.tool ?? "blocked";
        const item=resultTile(job.call,result,archiveBatch ? undefined : temperatureUnit);
        const exactHours=tool==="weather-day" && result.kind==="forecast" && result.status==="found" ? foundHours(result,times,temperatureUnit) : [];
        const reading = exactHours.length ? exactHours.join("; ") : tool==="dom-script" && result.changed>0 ? result.changed+" live changes" : tool === "annotate-ui" && result.applied ? "Mark applied to the visible card" :
          tool === "weather-summary" && result.status === "found"
          ? (item?.rawValue!=null ? item.value+" "+item.unit : result.value+" "+result.unit) + " · " + result.comparable + "/" + result.days + " days"
          : tool === "weather-day" && result.status === "found"
            ? [Number.isFinite(result.high) ? reportedTemperature(result.high,temperatureUnit) + " high" : "", Number.isFinite(result.low) ? reportedTemperature(result.low,temperatureUnit) + " low" : "",
                result.kind==="estimate" ? "Estimate" : result.kind==="forecast" ? (result.stale ? "Saved forecast" : "Forecast") : result.source].filter(Boolean).join(" · ")
            : tool==="inspect-ui" && result.snapshot?.visibleCount ? result.snapshot.cells.length + "/" +
                result.snapshot.visibleCount + " visible cells" : sources?.length ? sources.length +
                (sources.length===1 ? " public source" : " public sources") : "";
        const step={id:job.id,tool,label:job.call?.label ?? "Unsupported step",status:result.status,reading,...(tool==="dom-script" ? {changes:result.changed ?? 0,viewportChanges:result.viewportChanges ?? 0} : {}),
          ...(item ? {tile:{...item,...(prefix ? {prefix} : {})}} : {}),
          ...(job.call?.path ? {path:job.call.path} : {}),...(prefix ? {prefix} : {}),...(sources?.length ? {sources} : {}),
          ...(date(result.date) ? {date:result.date} : {}),...(result.applied && result.annotation ? {annotation:result.annotation} : {})};
        steps.push(step);
        if (job.call) evidence.push({id:job.id,tool,result});
        if (job.call?.tool==="annotate-ui" && result.status!=="found") visited.delete(job.call.tool+"\n"+job.call.key);
      }
      onProgress?.({steps,active:[]});
      if(comparison && !archiveBatch){
        const result=verifiedTemperatureComparison(comparison,evidence,steps,temperatureUnit);
        if(result.checked) return result;
      }
      if(mayBatch && hasForecastDates())forceFinish=true;
      if(!annotationRequest && !domRequest && pending.every(job=>job.status==="already-checked") && steps.some(step=>step.status==="found"))
        forceFinish=true;
      if (pending.every(job=>!job.call))
        return {message:"The model asked for tools this workflow can’t use. See the completed steps.",steps,sources:[]};
    }
    if(archiveBatch) return renderStationArchive(calls,decision.archivePreference,today,evidence,steps);
    // Once the budget is spent, the model gets a final turn to summarize the evidence.
    if (toolCalls>=maxTools && round+1<maxRounds) {
      signal.throwIfAborted();
      const final=await decide({question,today,selected,model,temperatureUnit,...(recent?.length ? {recent:recent.slice(-3)} : {}),allowCloud:true,evidence:compactEvidence(evidence,localForecastComparison ? times : []),finishOnly:true},signal).catch(error=>{
        signal.throwIfAborted();
        if(error?.askStatusCode===429 && !annotationRequest && !domRequest) return {status:"rate-limited"};
        throw error;
      });
      if(final?.status==="rate-limited"){
        if(!hasForecastDates())return {message:"Groq hit its rate limit. "+missingDatesMessage(),steps,sources:[]};
        const checked=checkedWeatherFallback(question,evidence,steps,temperatureUnit);
        if(checked) return checked;
      }
      signal.throwIfAborted();
      if(comparison) return verifiedTemperatureComparison(comparison,evidence,steps,temperatureUnit);
      if(final?.status==="ready" && final.decision?.action==="finish" && !hasForecastDates(final.decision.citations ?? []))
        return {message:missingDatesMessage(),steps,sources:[]};
      if(final?.status==="ready" && final.decision?.comparison){
        return (localForecastComparison ? summarizePlannedHours(final.decision.comparison,forecastDates,times,evidence,steps,temperatureUnit,question) : null) ??
          {message:"I couldn’t verify all the hourly readings needed for that comparison.",steps,sources:[]};
      }
      if(final?.status==="ready" && final.decision?.action==="finish" && (!annotationRequest || marked()) && (!domRequest || modifiedDom())) return firstFinish(final.decision,steps) ??
        {message:"The workflow reached its limit. See the completed steps.",steps,sources:[]};
      break;
    }
  }
  if(comparison && steps.length) return verifiedTemperatureComparison(comparison,evidence,steps,temperatureUnit);
  return { message:"The workflow reached its limit before it could finish. See the completed steps.",steps,sources:[] };
}

export async function executeAggregateBatch(requests,context) {
  const {today,signal,read,onProgress}=context;
  const steps=[];
  const lines=[],tiles=[];
  for(let i=0;i<requests.length;i+=3) {
    const group=requests.slice(i,i+3);
    signal.throwIfAborted();
    onProgress?.({steps,active:group.map(request=>request.label)});
    const outcomes=await Promise.all(group.map(async request=>{
      const call=toolRequest({tool:"weather-summary",args:{path:request.path}},today);
      if(!call) return {status:"blocked"};
      try { return (await executeTool(call,{read,signal})).result; }
      catch { signal.throwIfAborted(); return {status:"unavailable"}; }
    }));
    signal.throwIfAborted();
    for(const [j,result] of outcomes.entries()){
      const request=group[j];
      const has=Number.isFinite(result.value);
      const raw=has && result.field==="snow" && result.operation==="sum" ? result.value/2.54 : result.value;
      const units=has && result.field==="snow" && result.operation==="sum" ? " in" :
        result.unit==="days" ? (raw===1 ? " day" : " days") : result.unit ? " "+result.unit : "";
      const reading=has ? new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(raw)+units : "No comparable readings";
      const tile=resultTile({tool:"weather-summary",label:request.label,path:request.path,query:parseWeatherStatistics(request.path,today)},result);
      if(tile) tiles.push({...tile,label:request.label});
      const coverage=result.days && result.comparable<result.days ? " · "+result.comparable+"/"+result.days+" days covered" : "";
      lines.push("- **"+request.label+"**: "+reading);
      steps.push({id:"s"+(steps.length+1),tool:"weather-summary",label:request.label,path:request.path,status:result.status,reading:reading+coverage});
    }
  }
  return {message:lines.join("\n"),steps,sources:[],tiles};
}

/** The narrow chat supports readable Markdown without injecting HTML, images, or model-provided links. */
export function paintResearchReply(container, markdown) {
  const surface=document.createElement("div");
  surface.className="home-ask-research-reply";
  const lines=cleanAskLanguage(markdown).slice(0,3600).split(/\r?\n/);
  const inline=(target,text)=>{
    const token=/\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`/g;
    let end=0;
    for(const match of text.matchAll(token)) {
      target.append(document.createTextNode(text.slice(end,match.index)));
      const item=document.createElement(match[1]?"strong":match[2]?"em":"code");
      item.textContent=match[1] ?? match[2] ?? match[3];
      target.append(item);
      end=match.index+match[0].length;
    }
    target.append(document.createTextNode(text.slice(end)));
  };
  const entries=(row)=>row.trim().replace(/^\||\|$/g,"").split("|").map(cell=>cell.trim());
  let list,paragraph;
  for(let i=0;i<lines.length;i++) {
    const line=lines[i].trim();
    if(!line) {list=paragraph=null;continue;}
    const heading=/^#{1,5}\s+(.+)$/.exec(line);
    const item=/^(?:([-*])|(\d+)\.)\s+(.+)$/.exec(line);
    if(heading) {
      const header=document.createElement("h3");
      inline(header,heading[1]);surface.append(header);list=paragraph=null;
    } else if(line.includes("|") && /^\s*\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)+\s*\|?\s*$/.test(lines[i+1] ?? "")) {
      const wrap=document.createElement("div"),table=document.createElement("table"),header=document.createElement("thead"),
        body=document.createElement("tbody"), columns=entries(line).slice(0,6);
      wrap.className="home-ask-research-table";
      const appendRow=(target,cells,tag)=>{
        const row=document.createElement("tr");
        for(const [index] of columns.entries()) {
          const cell=document.createElement(tag);
          if(tag==="th") cell.scope="col";
          inline(cell,cells[index] ?? "");
          row.append(cell);
        }
        target.append(row);
      };
      appendRow(header,columns,"th");i++;
      let count=0;
      while(i+1<lines.length && lines[i+1].includes("|") && count++<20) appendRow(body,entries(lines[++i]),"td");
      table.append(header,body);wrap.append(table);surface.append(wrap);list=paragraph=null;
    } else if(item) {
      const tag=item[1]?"ul":"ol";
      if(list?.localName!==tag) {
        list=document.createElement(tag);
        if(tag==="ol" && Number(item[2])>1) list.start=Math.min(Number(item[2]),100);
        surface.append(list);
      }
      const entry=document.createElement("li");
      inline(entry,item[3]);list.append(entry);paragraph=null;
    } else {
      list=null;
      if(!paragraph) {paragraph=document.createElement("p");surface.append(paragraph);}
      else paragraph.append(document.createElement("br"));
      inline(paragraph,line);
    }
  }
  container.replaceChildren(surface);
}
