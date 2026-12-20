import { readSurfQuality } from "./surf-quality.js";
import type { Database } from "../storage/database.js";
import { dateInZone, items, record, shiftDay, utcHour } from "../weather/model.js";
import { getSource,sourceURL } from "../weather/upstream.js";
import { distanceKm,getMarineForecast,MarineCoverageError } from "./providers.js";
import { readSurfBatch,storeSurfBatch,type Dataset,type Point,type Site,type SurfBatch,type SurfRow } from "./surf-store.js";

const DAY=86_400_000;
const stationsUrl="https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions";
const noaa="https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";
const atmospheric="https://api.open-meteo.com/v1/forecast";
const degree="°";
const limit=(n:unknown,lo:number,hi:number)=>typeof n==="number" && Number.isFinite(n) && n>=lo && n<=hi ? n : null;
const trackedAtmosphere=[
  ["temperature_2m","airTemperatureC","°C",-100,70],["wind_speed_10m","windSpeedMs","m/s",0,150],
  ["wind_direction_10m","windDirectionDeg",degree,0,360],["wind_gusts_10m","gustMs","m/s",0,170],
] as const;
const readSmall=(url:URL,ttl:number)=>getSource(url,ttl,{timeout:4500,maxBytes:1_800_000});
const read=(url:URL,ttl:number)=>getSource(url,ttl,{timeout:5500,maxBytes:550_000});
type Parsed = { receiptId?:string|undefined; site:Site; rows:SurfRow[] };
export function readSurfScope(query:unknown) {
  const q=record(query);
  const number=(v:unknown)=>typeof v==="number" ? v : typeof v==="string" && /^-?\d+(?:\.\d+)?$/.test(v) ? Number(v) : NaN;
  const latitude=limit(number(q.latitude),-90,90), longitude=limit(number(q.longitude),-180,180);
  const timezone=typeof q.timezone==="string" && q.timezone.length<=80 ? q.timezone : null;
  if(latitude===null || longitude===null || !timezone) return null;
  try {new Intl.DateTimeFormat("en",{timeZone:timezone});} catch {return null;}
  // Reuse the same cache location across nearby pin movements.
  const key=latitude.toFixed(3)+","+longitude.toFixed(3);
  return {key,latitude:Number(latitude.toFixed(3)),longitude:Number(longitude.toFixed(3)),timezone};
}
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
async function ocean(site:Site):Promise<Parsed> {
  const {series,capture}=await getMarineForecast({...site,days:9},read);
  return {receiptId:capture.receiptId,site:{key:site.key,...series.location},rows:series.readings.map(r=>({
    validAt:r.validAt,waveHeightM:r.waveHeightM,wavePeriodS:r.wavePeriodS,waveDirectionDeg:r.waveFromDegrees,
    swellHeightM:r.swellHeightM,swellPeriodS:r.swellPeriodS,swellDirectionDeg:r.swellFromDegrees,
    windWaveHeightM:r.windWaveHeightM,seaSurfaceTemperatureC:r.seaSurfaceTemperatureC,seaLevelMslM:r.seaLevelHeightM,
  }))};
}
export function surfAirRows(body:unknown):SurfRow[] {
  const feed=record(body), hourly=record(feed.hourly),units=record(feed.hourly_units),hours=items(hourly.time);
  if (feed.utc_offset_seconds!==0 || hours.length>216) return [];
  return hours.flatMap((value,i)=>{
    const validAt=utcHour(value);
    if (!validAt) return [];
    const row:SurfRow={validAt};
    for(const [key,field,unit,lo,hi] of trackedAtmosphere){
      if(units[key]!==unit || items(hourly[key]).length!==hours.length) continue;
      const val=limit(items(hourly[key])[i],lo,hi);
      if(val!==null) row[field]=field.endsWith("Deg") && val===360 ? 0 : val;
    }
    return Object.keys(row).length>1 ? [row] : [];
  });
}
async function air(site:Site):Promise<Parsed> {
  const reply=await read(sourceURL(atmospheric,{latitude:site.latitude,longitude:site.longitude,timezone:"GMT",
    forecast_days:9,wind_speed_unit:"ms",hourly:trackedAtmosphere.map(x=>x[0]).join(",")}),20*60_000);
  return {receiptId:reply.receiptId,site,rows:surfAirRows(JSON.parse(reply.body))};
}
function nearestStation(body:unknown,here:Point):Site|null {
  const data=record(body);
  const candidates=items(data.stations ?? data.stationList).flatMap(raw=>{
    const s=record(raw), latitude=limit(s.lat,-90,90),longitude=limit(s.lng ?? s.lon,-180,180);
    if(latitude===null || longitude===null || typeof s.id!=="string" || !/^\d{7}$/.test(s.id) || typeof s.name!=="string") return [];
    if(s.greatlakes===true) return [];
    const distance=distanceKm(here,{latitude,longitude});
    return distance<=30 ? [{distance,key:s.id,stationId:s.id,stationName:s.name.slice(0,120),latitude,longitude}] : [];
  }).sort((a,b)=>a.distance-b.distance);
  return candidates[0]??null;
}
export function surfTideRows(body:unknown):SurfRow[] {
  const data=items(record(body).predictions);
  if (data.length>64) return [];
  return data.flatMap(raw=>{
    const r=record(raw);
    if (typeof r.t!=="string" || !/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d$/.test(r.t)) return [];
    const when=Date.parse(r.t.replace(" ","T")+":00Z");
    const value=typeof r.v==="string" && /^-?\d+(?:\.\d+)?$/.test(r.v) ? Number(r.v) : r.v;
    const height=limit(value,-12,30);
    if(!Number.isFinite(when) || height===null || (r.type!=="H" && r.type!=="L")) return [];
    return [{validAt:new Date(when).toISOString(),tideHeightM:height,tideStage:r.type==="H" ? "high" : "low"}];
  });
}
async function stationTide(db:Database,site:Site,today:string) {
  // US station predictions only. Require a nearby station; never relabel modeled MSL as chart-datum tide.
  const possibleUs=site.latitude>=17 && site.latitude<=72 && site.longitude>=-180 && site.longitude<=-60;
  if(!possibleUs) return null;
  const stations=await readSmall(new URL(stationsUrl),7*DAY);
  const station=nearestStation(JSON.parse(stations.body),site);
  if(!station?.stationId) return null;
  const last=shiftDay(today,7);
  return cached(db,"tide",station.key,async()=>{
    const reply=await read(sourceURL(noaa,{station:station.stationId!,begin_date:shiftDay(today,-1).replaceAll("-",""),
      end_date:last.replaceAll("-",""),product:"predictions",datum:"MLLW",units:"metric",time_zone:"gmt",
      interval:"hilo",format:"json",application:"Regardless"}),12*3_600_000);
    return {receiptId:reply.receiptId,site:station,rows:surfTideRows(JSON.parse(reply.body))};
  },last+"T00:00:00Z");
}
function groupRows(rows:SurfRow[],zone:string) {
  const groups=new Map<string,SurfRow[]>();
  for (const row of rows) {
    const date=dateInZone(row.validAt,zone);
    const group=groups.get(date)??[];
    group.push(row);groups.set(date,group);
  }
  return groups;
}
export function summarizeSurf({days,zone,marine,atmosphere,tide}:{days:string[];zone:string;marine?:SurfBatch|null;atmosphere?:SurfBatch|null;tide?:SurfBatch|null}) {
  const waves=groupRows(marine?.rows??[],zone), air=groupRows(atmosphere?.rows??[],zone), levels=groupRows(tide?.rows??[],zone);
  const peak=(rows:SurfRow[],key:keyof SurfRow)=>rows.reduce<SurfRow|undefined>((max,row)=>
    typeof row[key]==="number" && (!max || Number(row[key])>Number(max[key])) ? row : max,undefined);
  const at=(row:SurfRow|undefined,key:keyof SurfRow)=>typeof row?.[key]==="number" ? Number(row[key]) : null;
  const avg=(rows:SurfRow[],key:keyof SurfRow)=>{
    const values=rows.flatMap(row=>typeof row[key]==="number" ? [Number(row[key])] : []);
    return values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
  };
  return days.map(date=>{
    const ocean=waves.get(date)??[], wind=air.get(date)??[], extrema=levels.get(date)??[];
    const wave=peak(ocean,"waveHeightM"), swell=peak(ocean,"swellHeightM"), strongest=peak(wind,"windSpeedMs");
    const lows=extrema.flatMap(r=>r.tideStage==="low" && typeof r.tideHeightM==="number" ? [r.tideHeightM] : []);
    const highs=extrema.flatMap(r=>r.tideStage==="high" && typeof r.tideHeightM==="number" ? [r.tideHeightM] : []);
    return {date,waveHeightM:at(wave,"waveHeightM"),wavePeriodS:at(wave,"wavePeriodS"),waveDirectionDeg:at(wave,"waveDirectionDeg"),
      swellHeightM:at(swell,"swellHeightM"),swellPeriodS:at(swell,"swellPeriodS"),seaSurfaceTemperatureC:avg(ocean,"seaSurfaceTemperatureC"),
      seaLevelMslM:avg(ocean,"seaLevelMslM"),airTemperatureC:at(peak(wind,"airTemperatureC"),"airTemperatureC"),
      windSpeedMs:at(strongest,"windSpeedMs"),windDirectionDeg:at(strongest,"windDirectionDeg"),gustMs:at(peak(wind,"gustMs"),"gustMs"),
      tideLowM:lows.length ? Math.min(...lows) : null,tideHighM:highs.length ? Math.max(...highs) : null,
      tideStation:extrema.length ? tide?.site.stationName ?? null : null,
      tides:extrema.map(row=>({validAt:row.validAt,heightM:row.tideHeightM,stage:row.tideStage})),
      waveHours:ocean.filter(row=>typeof row.waveHeightM==="number").length};
  });
}
export async function readHomeSurfForecast(db:Database,site:NonNullable<ReturnType<typeof readSurfScope>>) {
  const today=dateInZone(new Date(),site.timezone);
  const days=Array.from({length:7},(_,i)=>shiftDay(today,i));
  const [marine,atmosphere,tide,waterQuality]=await Promise.allSettled([
    cached(db,"offshore",site.key,()=>ocean(site)),cached(db,"atmosphere",site.key,()=>air(site)),stationTide(db,site,today),readSurfQuality(db,site,today),
  ]);
  const primary=marine.status==="fulfilled" ? marine.value : null;
  const rows=summarizeSurf({days,zone:site.timezone,marine:primary,atmosphere:atmosphere.status==="fulfilled" ? atmosphere.value : null,
    tide:tide.status==="fulfilled" ? tide.value : null});
  return {days:rows,source:"Open-Meteo Marine",kind:"offshore-model",
    status:rows.some(row=>row.waveHeightM!==null) ? "ready" : marine.status==="rejected" ? "unavailable" : "no-coverage",
    stale:Boolean(primary && Date.parse(primary.expiresAt)<=Date.now()),retrievedAt:primary?.retrievedAt ?? null,
    waterQuality:waterQuality.status==="fulfilled" ? waterQuality.value : {status:"unavailable",samples:[]},
    tideStation:tide.status==="fulfilled" ? tide.value?.site.stationName : null,tideDatum:"MLLW"};
}
