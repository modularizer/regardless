import { aggregateValue, parseWeatherStatistics } from "./weather-statistics.js";

const operations = ["avg","sum","min","max","count"];
const fields = ["high","low","rain","snow","precip","wind","gust"];
const units = ["f","c","in","mm","cm","mph","kmh","mps"];
const operators = ["none","gt","gte","lt","lte","eq","ne"];
const preferences = ["none","higher","lower"];
const choice = values => ({type:"string",enum:values});
const objectSchema = properties => ({type:"object",additionalProperties:false,properties,required:Object.keys(properties)});

export const archivePlanName = "station_archive_selection";
export const archivePlanSchema = objectSchema({
  intervals:{type:"array",items:objectSchema({
    operation:choice(operations),metric:choice(fields),unit:choice(units),
    start:{type:"string"},end:{type:"string"},operator:choice(operators),threshold:{type:"number"},
  })},
  preference:choice(preferences),
});

// Only bounded past station aggregates go through this plan. Hourly, estimated,
// rolling, grouped and sourced research continue through the full workflow.
export function wantsStationArchivePlan(question) {
  return typeof question==="string" &&
    /\b(?:observed|measured|recorded|historical|station|past|previous|last|(?:19|20)\d{2})\b/i.test(question) &&
    /\b(?:average|mean|totals?|sum|max(?:imum)?|min(?:imum)?|largest|smallest|highest|lowest|hottest|coldest|wettest|driest|how many days|(?:number|count) of days|more (?:(?:measured|observed|recorded) )?(?:rain|snow))\b/i.test(question) &&
    !/\b(?:forecasts?|predicted|projected|tomorrow|tonight|next (?:week|month)|today|hourly|per hour|rolling|consecutive|in a row|all[- ]time|all history|by (?:year|month of year)|each of the last|all (?:years|months)|rank(?:ed|ing)?|compare (?:locations|cities)|(?:between|in each) (?:cities|towns|places)|look up|online|wikipedia|web|overlay|highlight|chart|plot)\b/i.test(question) &&
    !/\b(?:use|include|allow|with|prefer)\s+(?:(?:historical|modeled|model)\s+)?(?:estimates?|reanalysis)\b/i.test(question);
}

export const archivePlanInstructions = `Choose the station statistics and exact inclusive date intervals needed to answer the question. Do not answer or invent values. Dates must be YYYY-MM-DD and before today. Expand months to their real first and last dates, respecting leap years and the requested periods. Map average daily low to avg low, hottest measured daily high to max high, total rainfall to sum rain, liquid-equivalent total precipitation to precip, and snowfall depth to snow. For a day count, choose the appropriate metric, comparison operator, threshold and its original unit; a day count is not a sum. For other operations use operator none and threshold 0. Honor explicit units; default temperature to the indicated preference, precipitation/snow to inches and wind to mph. Include every requested weather statistic. IMPORTANT: the app automatically reports how many days had measurements for every statistic. Coverage, gaps, missing days and number of days with a reading are not additional interval rows. Only use count when the weather itself must meet a threshold (such as at or above a temperature), and then operator must not be none. When asked which period was colder, warmer, wetter or drier, set lower or higher as appropriate. Calendar months and their requested endpoints control; do not substitute forecasts or estimates. The app already knows the location, so do not ask where. Return an empty intervals array if this cannot be expressed as simple daily aggregates, rather than silently changing the request.`;

export function archiveDecision(raw,today) {
  if (!Array.isArray(raw?.intervals) || raw.intervals.length<1 || raw.intervals.length>6 || !preferences.includes(raw.preference)) return null;
  const signature = row => JSON.stringify([row.operation,row.metric,row.unit,row.operator,row.threshold]);
  const calls=[];
  const rows=[];
  for (const row of raw.intervals) {
    // Coverage is returned with every result; don't run a duplicate unfiltered
    // day count when the same metric and window already have an aggregate.
    if(row?.operation==="count" && row.operator==="none" && row.threshold===0 &&
       raw.intervals.some(other=>other && other.operation!=="count" &&
         other.metric===row.metric && other.start===row.start && other.end===row.end)) continue;
    if (!row || !operations.includes(row.operation) || !fields.includes(row.metric) || !units.includes(row.unit) ||
        !/^\d{4}-\d\d-\d\d$/.test(row.start) || !/^\d{4}-\d\d-\d\d$/.test(row.end) ||
        !Number.isFinite(row.threshold) || !operators.includes(row.operator) ||
        (row.operation==="count" ? row.operator==="none" : row.operator!=="none" || row.threshold!==0)) return null;
    const predicate=row.operation==="count" ? row.operator+"/"+row.threshold+"/" : "";
    const path="/stats/"+row.operation+"/"+row.metric+"/"+predicate+row.unit+"/past/from/"+row.start+"/to/"+row.end;
    if (calls.some(call=>call.args.path===path) || !parseWeatherStatistics(path,today)?.aggregate) return null;
    calls.push({tool:"weather-summary",args:{path}});
    rows.push(row);
  }
  const comparable=rows.length===2 && signature(rows[0])===signature(rows[1]);
  if (!calls.length || raw.preference!=="none" && !comparable) return null;
  return {action:"tools",calls,archivePreference:comparable && raw.preference==="none" ? "lower" : raw.preference};
}

// Revalidate when decoding a provider decision; only simple measured archives
// may use the deterministic renderer, not estimates or arbitrary tool steps.
export function validArchiveBatch(calls,preference,today) {
  if(!preferences.includes(preference) || !Array.isArray(calls) || !calls.length || calls.length>6) return false;
  const paths=calls.map(call=>call?.tool==="weather-summary" && !call.args?.place && call.args?.path);
  const pattern=/^\/stats\/(?:count\/(?:high|low|rain|snow|precip|wind|gust)\/(?:gt|gte|lt|lte|eq|ne)\/-?\d{1,5}(?:\.\d{1,4})?|(?:min|max|avg|sum)\/(?:high|low|rain|snow|precip|wind|gust))\/(?:f|c|in|cm|mm|mph|kmh|mps)\/past\/from\/\d{4}-\d\d-\d\d\/to\/\d{4}-\d\d-\d\d$/;
  return paths.every(path=>pattern.test(path) && parseWeatherStatistics(path,today)?.aggregate) &&
    new Set(paths).size===paths.length && (preference==="none" ||
      paths.length===2 && paths[0].split("/past/")[0]===paths[1].split("/past/")[0]);
}

export function renderStationArchive(calls, preference, today, evidence, steps) {
  const rows=calls.map((call,index)=>({query:parseWeatherStatistics(call.args.path,today),result:evidence[index]?.result}));
  const period=q=>q.from===q.until ? q.from : q.from+" to "+q.until;
  const available=r=>r?.source==="station measurements" && r.status==="found" &&
    Number.isFinite(r.value) && r.comparable>0;
  const lines=rows.map(({query:q,result:r})=>{
    if (!r || !Number.isInteger(r.comparable) || !Number.isInteger(r.days))
      return "- **"+q.title+" · "+period(q)+"**: station archive unavailable.";
    const title=q.operation==="count" ? q.description.split(" · ")[0] : q.title;
    const stat=available(r) ? aggregateValue(r.value,q)+(r.date ? " on "+r.date : "") : "no comparable measurements";
    return "- **"+title+" · "+period(q)+"**: "+stat+" ("+r.comparable+"/"+r.days+" days measured).";
  });
  if(preference!=="none"){
    const [a,b]=rows;
    if (rows.every(({result:r})=>available(r))) {
      const delta=a.result.value-b.result.value;
      const difference=aggregateValue(Math.abs(delta)-(a.query.output==="f" ? 32/1.8 : 0),a.query);
      const winner=(delta>0)===(preference==="higher") ? a : b;
      const full=rows.every(({result:r})=>r.comparable===r.days);
      lines.unshift(delta===0 ? (full ? "**The two periods tied.**" : "**The recorded values tied.**") :
        "**"+period(winner.query)+"** was "+preference+" by **"+difference+"**"+
        (full ? "." : " on the days measured."),"");
      if (!full) lines.push("","Incomplete station coverage; these are not full-period comparisons.");
    } else lines.push("","There aren’t enough station measurements to compare both periods.");
  } else if (rows.some(({result:r})=>available(r) && r.comparable<r.days)) {
    lines.push("","Values are for the measured days only.");
  }
  const tiles=steps.flatMap((step,i)=>{
    const query=rows[i]?.query;
    if (step.status!=="found" || !step.tile || !query) return [];
    const label=query.operation==="count" ? query.description.split(" · ")[0] :
      query.operation==="max" && query.field==="high" ? "Peak temperature" :
      query.operation==="min" && query.field==="low" ? "Lowest temperature" : step.tile.label;
    return [{...step.tile,label}];
  });
  return {message:lines.join("\n"),steps,sources:[],tiles,stationArchive:true};
}
