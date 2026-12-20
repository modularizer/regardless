/** Backfill configured, viewed, and explicitly queried weather history off the request path. */
import { homePastWeather } from "../answer-tools/home-weather.js";
import { resolvePoint } from "../weather/location.js";
import { dateInZone, shiftDay, validDay } from "../weather/model.js";
import { providerDatabase } from "../weather/provider-archive.js";
import { configuredCollectionPlaces } from "./configured-places.js";

type Watched = { latitude: number; longitude: number; timezone: string };
type Kind = "snow" | "rain" | "precip" | "high" | "low" | "wind" | "gust" | "estimate";
type Job = { key: string; end: string; recent: boolean; kind: Kind; input: Record<string, string | number> };
type Progress = { retryAt: number; failures: number };
const kinds: Kind[] = ["snow", "rain", "precip", "high", "low", "wind", "gust", "estimate"];
const floor = 1940;
const hour = 3_600_000;
const rotateEvery = 6 * hour;
// Leave capacity for interactive requests, even during a large backfill.
const stationDelay = 8_000;
const estimateDelay = 120_000;
const recentPlaces=new Map<string,Watched>();
const sqlPriority=new Map<string,Job>();
type SqlGap={field:string;from:string;until:string;estimate:boolean};
// Current browser location joins the host queue only from its local write route.
export function requestHistoryWarm(input:unknown): boolean {
  if(!process.env.DATABASE_URL || process.env.REGARDLESS_PREWARM_HISTORY==="0" ||
     !input || typeof input!=="object") return false;
  const {latitude,longitude,timezone}=input as Partial<Watched>;
  if(typeof latitude!=="number" || !Number.isFinite(latitude) || Math.abs(latitude)>90 ||
    typeof longitude!=="number" || !Number.isFinite(longitude) || Math.abs(longitude)>180 ||
    typeof timezone!=="string" || timezone.length>64) return false;
  try { new Intl.DateTimeFormat("en",{timeZone:timezone}); } catch { return false; }
  const key=[latitude,longitude,timezone].join("/");
  recentPlaces.delete(key);
  // Keep recently viewed locations rather than permanently freezing the queue
  // after the first four views. Configured and explicitly queried places are separate.
  if(recentPlaces.size>=4){
    const eldest=recentPlaces.keys().next().value;
    if(eldest!==undefined)recentPlaces.delete(eldest);
  }
  recentPlaces.set(key,{latitude,longitude,timezone});
  return true;
}

export function sqlHistoryPrewarmJobs(place:Watched,gaps:readonly SqlGap[],now=new Date()):Job[] {
  const yesterday=shiftDay(dateInZone(now,place.timezone),-1);
  const published=shiftDay(yesterday,-6);
  const prefix=[place.latitude,place.longitude,place.timezone].join("/");
  const jobs=new Map<string,Job>();
  const estimated=new Map<string,{from:string;end:string}>();
  for(const gap of gaps){
    const kind=gap.estimate ? "estimate" : gap.field as Kind;
    if(!kinds.includes(kind) || kind==="estimate" && !gap.estimate || !validDay(gap.from) || !validDay(gap.until) ||
       gap.from<floor+"-01-01" || gap.from.slice(0,4)!==gap.until.slice(0,4))continue;
    const end=gap.until<(gap.estimate ? published : yesterday) ? gap.until : gap.estimate ? published : yesterday;
    if(end<gap.from)continue;
    const from=gap.from.slice(0,4)+"-01-01";
    if(gap.estimate){if(!estimated.has(from) || estimated.get(from)!.end<end)estimated.set(from,{from,end});continue;}
    const count=Math.round((Date.parse(end)-Date.parse(from))/86_400_000)+1;
    const key=prefix+"/"+from.slice(0,4)+"/"+kind+"/requested-"+end;
    jobs.set(key,{key,end,recent:end>=shiftDay(yesterday,-10),kind,input:{...place,end,count,searchDetails:"1",
      ...(kind==="high" || kind==="low" ? {observationSource:"station",temperatureArchive:kind} :
        kind==="wind" || kind==="gust" ? {observationSource:"station",windArchive:kind} :
        {observationSource:"station",dailyArchive:kind,...(kind==="snow" ? {stormReports:"1"}:{})})}});
  }
  const groups:{from:string;end:string;years:number}[]=[];
  for(const bucket of [...estimated.values()].sort((a,b)=>b.from.localeCompare(a.from))){
    const last=groups.at(-1);
    if(last && last.years<5 && shiftDay(bucket.end,1)===last.from){last.from=bucket.from;last.years++;}
    else groups.push({...bucket,years:1});
  }
  for(const {from,end} of groups){
    const count=Math.round((Date.parse(end)-Date.parse(from))/86_400_000)+1;
    const key=prefix+"/estimate/"+from+"/"+end;
    jobs.set(key,{key,end,recent:end>=shiftDay(published,-10),kind:"estimate",input:count>=3 ?
      {...place,dailyAggregate:JSON.stringify({operation:"max",field:"high",rollingDays:3,from,until:end,estimate:true})} :
      {...place,end,count,observationSource:"era5",historyIndex:"1"}});
  }
  return [...jobs.values()];
}

/** Request-specific missing buckets take priority over speculative warming. */
export function enqueueSqlHistoryGaps(place:Watched,gaps:readonly SqlGap[],now=new Date()):boolean {
  if(!requestHistoryWarm(place))return false;
  const jobs=sqlHistoryPrewarmJobs(place,gaps,now);
  for(const job of jobs)if(!sqlPriority.has(job.key))sqlPriority.set(job.key,job);
  return jobs.length>0;
}

export function* historyPrewarmJobs(places: Watched[], now: Date, bulkEstimates=false): Generator<Job> {
  const calendar = places.map(place => {
    const yesterday = shiftDay(dateInZone(now, place.timezone), -1);
    return { place, yesterday, year: Number(yesterday.slice(0, 4)) };
  });
  if (!calendar.length) return;
  for (let year = Math.max(...calendar.map(item => item.year)); year >= floor; year--) {
    const from = year + "-01-01";
    for (const kind of kinds) for (const { place, yesterday, year: localYear } of calendar) {
      if (year > localYear) continue;
      if(bulkEstimates && kind==="estimate") {
        if((localYear-year)%5) continue;
        const published=shiftDay(yesterday,-6);
        const end=year===localYear ? published : year+"-12-31";
        const first=Math.max(floor,year-4)+"-01-01";
        if(end < first || (Date.parse(end)-Date.parse(first))/86_400_000<2) continue;
        yield {key:[place.latitude,place.longitude,place.timezone,year,"estimate-bulk"].join("/"),end,recent:year===localYear,kind,
          input:{...place,dailyAggregate:JSON.stringify({operation:"max",field:"high",rollingDays:3,from:first,until:end,estimate:true})}};
        continue;
      }
      const end = year === localYear ? yesterday : year + "-12-31";
      const count = Math.round((Date.parse(end) - Date.parse(from)) / 86_400_000) + 1;
      const key = [place.latitude, place.longitude, place.timezone, year, kind].join("/");
      yield { key, end, recent: end >= shiftDay(yesterday, -10), kind, input: {
        ...place, end, count, searchDetails: "1",
        ...(kind === "estimate" ? { observationSource: "era5", historyIndex: "1" }
          : kind === "high" || kind === "low" ? { observationSource: "station", temperatureArchive: kind }
          : kind === "wind" || kind === "gust" ? { observationSource:"station", windArchive:kind }
          : { observationSource: "station", dailyArchive: kind, ...(kind === "snow" ? { stormReports: "1" } : {}) }),
      } };
    }
  }
}

export function recordPrewarmAttempt(previous: Progress | undefined, now: number, recent: boolean, complete: boolean): Progress {
  if (complete) return { retryAt: recent ? now + rotateEvery : Infinity, failures: 0 };
  const failures = (previous?.failures ?? 0) + 1;
  return { retryAt: now + Math.min(rotateEvery, 60_000 * 2 ** Math.min(failures - 1, 10)), failures };
}

async function readLocked(job: Job, now: Date) {
  const client = await providerDatabase().pool.connect();
  let mine = false, broken = false;
  const disconnected = () => { broken = true; };
  client.on("error", disconnected);
  try {
    const result = await client.query("SELECT pg_try_advisory_lock(1819141, 2179982) AS mine");
    mine = result.rows[0]?.mine === true;
    if (!mine) return "busy";
    const response = await homePastWeather(job.input, now);
    return ("sourceUnavailable" in response && response.sourceUnavailable ||
      "aggregateUnavailable" in response && response.aggregateUnavailable ||
      "dailyAggregate" in response && Number(response.dailyAggregate?.unfilled)>0) ? "partial" : "complete";
  } finally {
    if (mine && !broken) try { await client.query("SELECT pg_advisory_unlock(1819141, 2179982)"); }
    catch { broken = true; }
    client.off("error", disconnected);
    client.release(broken);
  }
}

export function startHistoryPrewarm(watchFile = process.env.REGARDLESS_COLLECTION_WATCH_FILE) {
  if (!process.env.DATABASE_URL || process.env.REGARDLESS_PREWARM_HISTORY === "0") return;
  const attempts = new Map<string, Progress>();
  const zones = new Map<string, string>();
  let places: Watched[] = [], reloadAt = 0, nextEstimate = 0, nextStation = 0;
  const later = (delay: number) => { setTimeout(() => void tick(), delay).unref(); };
  async function tick() {
    try {
      const now = new Date();
      if (+now >= reloadAt) {
        const configured = watchFile ? await configuredCollectionPlaces(watchFile) : {status:"off",places:[]};
        places = [];
        let zoneFailure = false;
        for (const place of configured.places) {
          const { latitude, longitude } = place;
          const key = latitude + "/" + longitude;
          try {
            const timezone = place.timezone ?? zones.get(key) ?? (await resolvePoint(latitude, longitude)).timezone;
            zones.set(key, timezone);
            places.push({ latitude, longitude, timezone });
          } catch { zoneFailure = true; }
        }
        reloadAt = +now + 60_000;
        const active = new Set(Array.from(historyPrewarmJobs([...places,...recentPlaces.values()], now,true), job => job.key));
        if (!zoneFailure && configured.status === "ready")
          for (const key of attempts.keys()) if (!active.has(key) && !sqlPriority.has(key)) attempts.delete(key);
      }
      let next = reloadAt;
      const all=[...new Map([...places,...recentPlaces.values()].map(p=>[[p.latitude,p.longitude,p.timezone].join("/"),p])).values()];
      const normal=historyPrewarmJobs(all,now,true);
      function* jobs(){
        yield* sqlPriority.values();
        yield* normal;
      }
      for (const job of jobs()) {
        const progress = attempts.get(job.key);
        const at = Math.max(progress?.retryAt ?? 0, job.kind === "estimate" ? nextEstimate : nextStation);
        if (at > +now) { next = Math.min(next, at); continue; }
        let result: Awaited<ReturnType<typeof readLocked>>;
        try { result = await readLocked(job, now); }
        catch { result = "partial"; }
        const finished = Date.now();
        if (result === "busy") { later(stationDelay); return; }
        attempts.set(job.key, recordPrewarmAttempt(progress, finished, job.recent, result === "complete"));
        if(result==="complete")sqlPriority.delete(job.key);
        if (job.kind === "estimate") nextEstimate = finished + estimateDelay;
        else nextStation = finished + stationDelay;
        later(stationDelay);
        return;
      }
      later(Math.max(stationDelay, next - Date.now()));
    } catch {
      // Failure to warm must never prevent the app from starting or answering.
      later(60_000);
    }
  }
  later(15_000);
}
