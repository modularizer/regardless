import { readSurfQuality } from "./surf-quality.js";
import type { Database } from "../storage/database.js";
import { dateInZone, shiftDay } from "../weather/model.js";
import { MarineCoverageError } from "./providers.js";
import { readSurfBatch,storeSurfBatch,type Dataset,type Site,type SurfRow } from "./surf-store.js";
import { findSurfTideStation,readSurfAir,readSurfOcean,readSurfScope,readSurfTides,summarizeSurf } from "./surf-domain.js";
export { readSurfScope,summarizeSurf,surfAirRows,surfTideRows } from "./surf-domain.js";

const DAY=86_400_000;
type Parsed = { receiptId?:string|undefined; site:Site; rows:SurfRow[] };
async function cached(db:Database,dataset:Dataset,key:string,pull:()=>Promise<Parsed>,coverage?:string) {
  const saved=await readSurfBatch(db,dataset,key,coverage);
  if(saved && Date.parse(saved.expiresAt)>Date.now()) return saved;
  try {
    const next=await pull();
    if (!next.receiptId || !next.rows.length) return saved;
    await storeSurfBatch(db,dataset,next.site,next.receiptId,next.rows);
    return await readSurfBatch(db,dataset,key,coverage);
  } catch(error) {
    if(error instanceof MarineCoverageError) return null;
    if(saved && Date.now()-Date.parse(saved.retrievedAt)<2*DAY) return saved;
    throw error;
  }
}
async function stationTide(db:Database,site:Site,today:string) {
  // Station heights use MLLW. Modeled MSL is displayed separately.
  const station=await findSurfTideStation(site);
  if(!station?.stationId) return null;
  const last=shiftDay(today,7);
  return cached(db,"tide",station.key,async()=>await readSurfTides(station,shiftDay(today,-1),last) ??
    {site:station,rows:[]},last+"T00:00:00Z");
}
export async function readHomeSurfForecast(db:Database,site:NonNullable<ReturnType<typeof readSurfScope>>,details=true) {
  const today=dateInZone(new Date(),site.timezone);
  const days=Array.from({length:7},(_,i)=>shiftDay(today,i));
  const [marine,atmosphere,tide,waterQuality]=await Promise.allSettled([
    cached(db,"offshore",site.key,()=>readSurfOcean(site)),details ? cached(db,"atmosphere",site.key,()=>readSurfAir(site)) : null,
    details ? stationTide(db,site,today) : null,details ? readSurfQuality(db,site,today) : null,
  ]);
  const primary=marine.status==="fulfilled" ? marine.value : null;
  const rows=summarizeSurf({days,zone:site.timezone,marine:primary,atmosphere:atmosphere.status==="fulfilled" ? atmosphere.value : null,
    tide:tide.status==="fulfilled" ? tide.value : null});
  return {days:rows,timezone:site.timezone,source:"Open-Meteo Marine",kind:"offshore-model",
    status:rows.some(row=>row.waveHeightM!==null) ? "ready" : marine.status==="rejected" ? "unavailable" : "no-coverage",
    stale:Boolean(primary && Date.parse(primary.expiresAt)<=Date.now()),retrievedAt:primary?.retrievedAt ?? null,
    waterQuality:waterQuality.status==="fulfilled" ? waterQuality.value : {status:"unavailable",samples:[]},
    tideStation:tide.status==="fulfilled" ? tide.value?.site.stationName : null,tideDatum:"MLLW"};
}
