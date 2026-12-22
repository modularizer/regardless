/** Warm only the daily archive series used by an ad-hoc PostgreSQL query. */
import { fillDailyArchiveGap, fillEra5AggregateGaps } from "../answer-tools/home-weather.js";
import { dailyAggregateGaps, parseDailyAggregate, measuredDailySnowSeries, type DailyPlace } from "../weather/daily-weather-index.js";
import { archiveSqlReads, type ArchiveField } from "../weather/archive-sql.js";
import { shiftDay } from "../weather/model.js";
import { enqueueSqlHistoryGaps } from "./prewarm.js";
import { providerDatabase } from "../weather/provider-archive.js";

const stationSeries:Record<ArchiveField,string>={
  high:"station:temperature:high:v1",low:"station:temperature:low:v1",
  snow:measuredDailySnowSeries,rain:"station:precip:rain:v1",precip:"station:precip:precip:v1",
  wind:"station:wind:wind:v1",gust:"station:wind:gust:v1",
};
const fields:Record<ArchiveField,string>={
  high:"high_c",low:"low_c",snow:"snowfall_cm",rain:"rain_mm",precip:"precipitation_mm",wind:"wind_kmh",gust:"gust_kmh",
};
const estimateSeries="estimate:era5:v1";
type Gap={field:ArchiveField;from:string;until:string;estimate:boolean};
const inflight=new Map<string,Promise<boolean>>();
const retryAfter=new Map<string,number>();
const maxParallel=3;

async function missing(place:DailyPlace, wanted:ArchiveField[], from:string, until:string, yesterday:string, estimate:boolean) {
  if(!wanted.length || from>until)return [];
  const plan=parseDailyAggregate(JSON.stringify({operation:"count",groups:wanted.map(field=>[{field,op:"gte",
    amount:0,unit: field==="high" || field==="low" ? "c" : field==="wind" || field==="gust" ? "kmh" : "mm"}]),
    from,until,estimate}),yesterday);
  if(!plan)throw new Error("Invalid daily archive scope");
  const gaps=await dailyAggregateGaps(place,plan);
  if(!gaps)throw new Error("Daily weather index unavailable");
  const allowed=new Set<string>(wanted);
  return gaps.filter(gap=>allowed.has(gap.field)).map(gap=>({...gap,field:gap.field as ArchiveField,estimate}));
}

function start(key:string, task:()=>Promise<boolean>) {
  const old=inflight.get(key);
  if(old)return old;
  if(inflight.size>=maxParallel || (retryAfter.get(key)??0)>Date.now())return undefined;
  const pending=Promise.resolve().then(task).catch(()=>false).then(ok=>{
    if(!ok){
      for(const [entry,until] of retryAfter)if(until<=Date.now())retryAfter.delete(entry);
      if(retryAfter.size<768)retryAfter.set(key,Date.now()+60_000);
    }
    return ok;
  }).finally(()=>{inflight.delete(key);});
  inflight.set(key,pending);
  return pending;
}

export async function prepareArchiveSql(
  place:DailyPlace,sql:unknown,from:string,through:string,yesterday:string,now:Date,signal?:AbortSignal,
) {
  const {observed,estimate}=archiveSqlReads(sql);
  const publishedThrough=shiftDay(yesterday,-6);
  const estimateThrough=publishedThrough < through ? publishedThrough : through;
  const scan=async()=>Promise.all([
    missing(place,observed,from,through,yesterday,false),
    missing(place,estimate,from,estimateThrough,yesterday,true),
  ]);
  const [stationGaps,estimateGaps]=await scan();
  const prefix=`${place.latitude}/${place.longitude}/${place.timezone}`;
  const groups:Gap[][]=[];
  for(const gap of estimateGaps) {
    const last=groups.at(-1);
    if(last && last.length<5 && Number(last.at(-1)!.from.slice(0,4))===Number(gap.from.slice(0,4))+1)last.push(gap);
    else groups.push([gap]);
  }
  const jobs=stationGaps.map(gap=>({key:`${prefix}/${gap.field}/${gap.from.slice(0,4)}/${gap.until}`,
    run:async()=>!(await fillDailyArchiveGap(place,gap.field,gap.from,gap.until,yesterday,now,false)).sourceUnavailable}));
  jobs.unshift(...groups.map(group=>({key:`${prefix}/era5/${group.at(-1)!.from.slice(0,4)}/${group[0]!.until}`,
    run:async()=>(await fillEra5AggregateGaps(place,group,yesterday,now))===0})));
  const deadline=Date.now()+11_000;
  const started=new Set<Promise<boolean>>();
  let failures=0;
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  signal?.addEventListener("abort",cancel,{once:true});
  if(signal?.aborted)cancel();
  const wait=new Promise<undefined>(resolve=>controller.signal.aborted ? resolve(undefined) :
    controller.signal.addEventListener("abort",()=>resolve(undefined),{once:true}));
  const timer=setTimeout(cancel,Math.max(0,deadline-Date.now()));
  try {
    while(jobs.length && !controller.signal.aborted) {
      const batch:Promise<boolean>[]=[];
      while(jobs.length && batch.length<maxParallel) {
        const job=jobs.shift()!;
        const pending=start(job.key,job.run);
        if(pending){started.add(pending);batch.push(pending);}
      }
      if(!batch.length)break;
      const results=await Promise.race([Promise.all(batch),wait]);
      if(!results)break;
      failures+=results.filter(ok=>!ok).length;
    }
  } finally { clearTimeout(timer); signal?.removeEventListener("abort",cancel); }
  if(signal?.aborted)throw new Error("Archive query cancelled");
  const [unfilledStations,unfilledEstimates]=started.size ? await scan() : [stationGaps,estimateGaps];
  const info=async (wanted:ArchiveField[], modeled:boolean, gapCount:number)=>{
    if(!wanted.length)return undefined;
    const end=modeled ? estimateThrough : through;
    const expectedDays=Math.max(0,Math.round((Date.parse(end)-Date.parse(from))/86_400_000)+1);
    const counts=await Promise.all(wanted.map(async field=>{
      const {rows}=await providerDatabase().pool.query<{days:number;first:string|null;last:string|null}>(`
        SELECT count(DISTINCT date)::int AS days, min(date)::text AS first, max(date)::text AS last FROM weather_day_readings
        WHERE place_key=$1 AND series=$2 AND date BETWEEN $3::date AND $4::date
          AND ${fields[field]} IS NOT NULL AND reading->>'reportKind' IS DISTINCT FROM 'storm'
      `,[`${place.latitude}/${place.longitude}/${place.timezone}`,modeled ? estimateSeries : stationSeries[field],from,end]);
      return [field,rows[0]??{days:0,first:null,last:null}] as const;
    }));
    return {requestedDays:expectedDays,series:Object.fromEntries(counts),uncheckedBuckets:gapCount,
      ...(modeled && end<through ? {publishedThrough} : {})};
  };
  const [observations,estimates]=await Promise.all([
    info(observed,false,unfilledStations.length),info(estimate,true,unfilledEstimates.length),
  ]);
  const warming=enqueueSqlHistoryGaps(place,[...unfilledStations,...unfilledEstimates],now);
  return {observations,estimates,failedAttempts:failures,warming};
}
