/** Postgres-only homepage read model. The browser-only runtime still uses the shared source/archive handlers. */
import type { Database } from "../storage/database.js";
import { parseForecastLocation } from "../weather/location-query.js";
import { dateInZone, record, shiftDay, validDay } from "../weather/model.js";

const minute=60_000;
const locationFields=["latitude","longitude","timezone","name","region"];
const choiceFields=["forecastSource","observationSource","elevation"];
const active=new Map<string,Promise<unknown>>();
const backoff=new Map<string,number>();
type SnapshotPlan={ key:string; freshFor:number; staleFor:number; forecast:boolean };
type SnapshotRow={payload:Record<string,unknown>;fresh_until:Date};

export function homeSnapshotPlan(route:string,input:unknown,now:Date):SnapshotPlan|null {
  const query=record(input);
  const selection=route==="homeForecast" ? choiceFields :
    route==="homeForecastHistory" ? [...choiceFields,"end","includeActuals"] :
    route==="homePastWeather" ? ["forecastSource","observationSource","end","count"] :
    route==="homeForecastContext" ? ["kind"] : null;
  if(!selection || Object.keys(query).some(key=>!locationFields.includes(key) && !selection.includes(key)))return null;
  if(selection.some(key=>query[key]!==undefined && !["string","number"].includes(typeof query[key])))return null;
  const forecast=route==="homeForecast";
  // Never key on profile, cookies, name, or display units. No private records are in these handlers.
  const place=parseForecastLocation(query,now);
  const today=dateInZone(now,place.timezone);
  if(route==="homeForecastHistory" || route==="homePastWeather"){
    if(query.end!==undefined && (typeof query.end!=="string" || !validDay(query.end) ||
       query.end<shiftDay(today,-14) || query.end>shiftDay(today,10)))return null;
  }
  if(route==="homePastWeather" && query.count!==undefined &&
     (!Number.isInteger(Number(query.count)) || Number(query.count)<1 || Number(query.count)>14))return null;
  if(route==="homeForecastContext" && !["air","marine","observations"].includes(String(query.kind)))return null;
  for(const key of ["forecastSource","observationSource"]) {
    if(query[key]!==undefined && !/^[a-z0-9_-]{1,80}$/i.test(String(query[key])))return null;
  }
  if(query.includeActuals!==undefined && !/^[01]$/.test(String(query.includeActuals)))return null;
  const key=JSON.stringify(["home-v1",route,today,place.latitude,place.longitude,place.timezone,place.elevation??null,
    ...selection.filter(name=>name!=="elevation").map(name=>query[name]===undefined ? null : String(query[name]))]);
  return {key,forecast,freshFor:route==="homeForecastContext" && query.kind==="observations" ? 2*minute : 5*minute,
    staleFor:forecast ? 90*minute : 0};
}

// Coalesce refreshes. Reads never wait for the full view refresh: a newer staged row is usable immediately.
let refreshTimer:ReturnType<typeof setTimeout>|undefined;
let refreshing=false, refreshDirty=false;
function refreshHomeSnapshots(db:Database) {
  refreshDirty=true;
  if(refreshTimer || refreshing)return;
  refreshTimer=setTimeout(async()=>{
    refreshTimer=undefined;
    refreshing=true;
    refreshDirty=false;
    try {
      await db.transaction(async client=>{
        await client.query("SET LOCAL statement_timeout='5s'");
        const lock=await client.query("SELECT pg_try_advisory_xact_lock(1819141,2400106) AS got");
        if(lock.rows[0]?.got)await client.query("REFRESH MATERIALIZED VIEW CONCURRENTLY public.home_weather_snapshots");
      });
    } catch { /* Indexed staged lookups remain valid if refresh fails. */ }
    finally {
      refreshing=false;
      if(refreshDirty)refreshHomeSnapshots(db);
    }
  },500);
  refreshTimer.unref();
}

function materializable(route:string,payload:Record<string,unknown>) {
  if(payload.stale===true || payload.archiveUnavailable===true)return false;
  return route==="homeForecast" ? Array.isArray(payload.days) && payload.days.length>0 : Object.keys(payload).length>0;
}

export async function readHomeSnapshot<T>(db:Database,route:string,input:unknown,now:Date,load:()=>Promise<T>):Promise<T> {
  const plan=homeSnapshotPlan(route,input,now);
  if(!plan)return load();
  let saved:SnapshotRow|undefined;
  try {
    const {rows}=await db.pool.query<SnapshotRow>(`
      SELECT payload,fresh_until
      FROM (
        (SELECT payload,fresh_until,materialized_at FROM public.home_weather_snapshots
          WHERE cache_key=$1 AND discard_after>$2)
        UNION ALL
        (SELECT payload,fresh_until,materialized_at FROM public.home_weather_snapshot_rows
          WHERE cache_key=$1 AND discard_after>$2)
      ) snapshots
      ORDER BY materialized_at DESC LIMIT 1`,[plan.key,now]);
    saved=rows[0];
    if(saved && +saved.fresh_until>+now)return saved.payload as T;
  } catch {
    // Existing installs can still serve the already-archived data during a rolling migration.
    return load();
  }
  const rebuild=():Promise<T>=>{
    const pending=active.get(plan.key);
    if(pending)return pending as Promise<T>;
    if(active.size>=8)return load();
    const work=(async()=>{
      const result=await load();
      const payload=record(result);
      if(materializable(route,payload)) {
        const bytes=JSON.stringify(payload);
        if(Buffer.byteLength(bytes)<=1_400_000){
          const rendered=new Date();
          const fetched=typeof payload.retrievedAt==="string" ? Date.parse(payload.retrievedAt) : NaN;
          const freshUntil=new Date(Math.min(+rendered+plan.freshFor,
            plan.forecast && Number.isFinite(fetched) ? fetched+15*minute : Infinity));
          const discardAfter=new Date(Math.max(+freshUntil,Number.isFinite(fetched) ? fetched+plan.staleFor : +rendered+plan.staleFor));
          if(+discardAfter>+rendered)try {
            await db.transaction(async client=>{
              await client.query(`INSERT INTO public.home_weather_snapshot_rows AS current
                (cache_key,payload,materialized_at,fresh_until,discard_after) VALUES($1,$2,$3,$4,$5)
                ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,materialized_at=excluded.materialized_at,
                  fresh_until=excluded.fresh_until,discard_after=excluded.discard_after
                WHERE excluded.materialized_at>=current.materialized_at`,[plan.key,bytes,rendered,freshUntil,discardAfter]);
              await client.query(`DELETE FROM public.home_weather_snapshot_rows WHERE cache_key IN
                (SELECT cache_key FROM public.home_weather_snapshot_rows ORDER BY materialized_at DESC,cache_key OFFSET 64)`);
            });
            refreshHomeSnapshots(db);
          } catch { /* The source handler already committed its provider receipts. */ }
        }
      }
      return result;
    })().finally(()=>active.delete(plan.key));
    active.set(plan.key,work);
    return work;
  };
  if(saved && plan.forecast){
    // Visible immediately with an honest stale flag; refresh through the ordinary DB-first provider path.
    if(active.size<8 && (backoff.get(plan.key)??0)<=Date.now()){
      backoff.delete(plan.key);
      if(backoff.size>=64)backoff.delete(backoff.keys().next().value!);
      backoff.set(plan.key,Date.now()+30_000);
      void rebuild().catch(()=>{});
    }
    return {...saved.payload,stale:true} as T;
  }
  return rebuild();
}
