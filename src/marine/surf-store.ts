import type { Database } from "../storage/database.js";

export type Dataset = "offshore" | "atmosphere" | "tide";
export type Point = { latitude:number; longitude:number };
export type Site = Point & { key:string; stationName?:string|undefined; stationId?:string|undefined };
export type SurfRow = {
  validAt:string;
  waveHeightM?:number|undefined; wavePeriodS?:number|undefined; waveDirectionDeg?:number|undefined;
  swellHeightM?:number|undefined; swellPeriodS?:number|undefined; swellDirectionDeg?:number|undefined; windWaveHeightM?:number|undefined;
  seaSurfaceTemperatureC?:number|undefined; seaLevelMslM?:number|undefined; airTemperatureC?:number|undefined;
  windSpeedMs?:number|undefined; windDirectionDeg?:number|undefined; gustMs?:number|undefined; tideHeightM?:number|undefined; tideStage?:"high"|"low"|undefined;
};
export type SurfBatch = {
  id:string; retrievedAt:string; expiresAt:string; rows:SurfRow[]; site:Site;
};
const columns=[
  ["waveHeightM","wave_height_m"],["wavePeriodS","wave_period_s"],["waveDirectionDeg","wave_direction_deg"],
  ["swellHeightM","swell_height_m"],["swellPeriodS","swell_period_s"],["swellDirectionDeg","swell_direction_deg"],
  ["windWaveHeightM","wind_wave_height_m"],["seaSurfaceTemperatureC","sea_surface_temperature_c"],
  ["seaLevelMslM","sea_level_msl_m"],["airTemperatureC","air_temperature_c"],
  ["windSpeedMs","wind_speed_ms"],["windDirectionDeg","wind_direction_deg"],["gustMs","gust_ms"],
  ["tideHeightM","tide_height_m"],["tideStage","tide_stage"],
] as const;
const names=columns.map(x=>x[1]).join(",");
const aliases=columns.map(([js,sql])=>sql+' AS "'+js+'"').join(",");
type Series = Omit<SurfBatch,"rows"|"site"|"retrievedAt"|"expiresAt"> & Point & {
  expiresAt:Date; retrievedAt:Date; siteKey:string; stationName?:string|undefined; stationId?:string|undefined
};
export async function readSurfBatch(db: Database,dataset:Dataset,key:string,minCoverage?:string):Promise<SurfBatch|null> {
  const series=(await db.pool.query<Series>(`
    SELECT s.id,s.site_key AS "siteKey",s.latitude,s.longitude,s.station_name AS "stationName",s.station_id AS "stationId",
           p.retrieved_at AS "retrievedAt",p.expires_at AS "expiresAt"
    FROM surf_series s JOIN provider_response_receipts p ON p.id=s.receipt_id
    WHERE s.dataset=$1 AND s.site_key=$2 AND ($3::timestamptz IS NULL OR EXISTS (
      SELECT 1 FROM surf_readings r WHERE r.series_id=s.id AND r.valid_at>=$3))
    ORDER BY p.retrieved_at DESC,s.id DESC LIMIT 1`,[dataset,key,minCoverage ?? null])).rows[0];
  if (!series) return null;
  const rows=(await db.pool.query<Omit<SurfRow,"validAt"> & {validAt:Date}>(
    `SELECT valid_at AS "validAt",${aliases} FROM surf_readings WHERE series_id=$1 ORDER BY valid_at`,[series.id])).rows
    .map(row=>({...row,validAt:row.validAt.toISOString()}));
  return {id:series.id,site:{key:series.siteKey,latitude:series.latitude,longitude:series.longitude,stationName:series.stationName,stationId:series.stationId},
    expiresAt:series.expiresAt.toISOString(),retrievedAt:series.retrievedAt.toISOString(),rows};
}

export async function storeSurfBatch(db:Database,dataset:Dataset,site:Site,receiptId:string,rows:SurfRow[]) {
  if (!/^[0-9a-f-]{36}$/i.test(receiptId) || rows.length===0 || rows.length>420) throw Error("No archived source readings to index.");
  const meta=dataset==="offshore" ? ["Open-Meteo Marine","offshore-model","MSL"]
    : dataset==="tide" ? ["NOAA CO-OPS","tide-prediction","MLLW"] : ["Open-Meteo","weather-model",null];
  await db.transaction(async client=>{
    const target=(await client.query<{id:string}>(`
      INSERT INTO surf_series(dataset,site_key,latitude,longitude,station_name,station_id,receipt_id,source,kind,datum)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT(dataset,site_key,receipt_id) DO NOTHING RETURNING id`,
      [dataset,site.key,site.latitude,site.longitude,site.stationName??null,site.stationId??null,receiptId,...meta])).rows[0];
    if (!target) return;
    const records=rows.map(row=>Object.fromEntries([["valid_at",row.validAt],...columns.map(([js,sql])=>[sql,row[js]??null])]));
    await client.query(`
      INSERT INTO surf_readings(series_id,valid_at,${names})
      SELECT $1,valid_at,${names} FROM jsonb_to_recordset($2::jsonb)
      AS r(valid_at timestamptz,${columns.map(([js,sql])=>sql+(js==="tideStage" ? " text" : " real")).join(",")})`,
      [target.id,JSON.stringify(records)]);
  });
}
