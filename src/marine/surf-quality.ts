import { createHash } from "node:crypto";
import type { Database } from "../storage/database.js";
import { shiftDay,validDay } from "../weather/model.js";
import { getSource,sourceURL } from "../weather/upstream.js";
import type { Site } from "./surf-store.js";

const endpoint="https://www.waterqualitydata.us/data/Result/search";
const attributes=["Turbidity","Depth, Secchi disk depth","Enterococcus","Enterococci","Escherichia coli","Dissolved oxygen (DO)","Lead","Mercury","Copper"];
type Sample = {provider:string;station:string;id:string;date:string;metric:string;unit:string|null;value:number|null;qualifier:string|null};
function csv(text:string) {
  const lines:string[][]=[];
  let row:string[]=[], word="", quoted=false;
  const finish=()=>{row.push(word);if(row.some(Boolean)) lines.push(row);row=[];word="";};
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if(c==='"') {
      if(quoted && text[i+1]==='"') {word+='"';i++;}
      else quoted=!quoted;
    } else if(!quoted && c===",") {row.push(word);word="";}
    else if(!quoted && c==="\n") finish();
    else if(quoted || c!=="\r") word+=c;
    if(lines.length>2500) throw Error("Too many nearby water-quality samples to summarize.");
  }
  if(quoted) throw Error("Incomplete water-quality data.");
  finish();
  return lines;
}
export function parseSurfQuality(text:string):Sample[] {
  if (!text.trim()) return [];
  const [header,...rows]=csv(text.replace(/^\uFEFF/,""));
  if(!header?.includes("CharacteristicName") || !header.includes("MonitoringLocationIdentifier")) throw Error("Unexpected Water Quality Portal layout.");
  const index=new Map(header.map((name,i)=>[name,i]));
  const seen=new Set<string>();
  const result:Sample[]=[];
  for(const row of rows){
    const get=(name:string)=>row[index.get(name)??-1]?.trim()??"";
    const date=get("ActivityStartDate"),metric=get("CharacteristicName"),station=get("MonitoringLocationIdentifier").slice(0,180);
    const matrix=get("ActivityMediaSubdivisionName");
    const type=get("ActivityTypeCode");
    if(!/^(?:Ocean(?: Water)?|Coastal(?: Water)?|Marine(?: Water)?|Estuary)$/i.test(matrix) ||
      /not accepted|rejected/i.test(get("ResultStatusIdentifier")) || /quality control|blank|spike/i.test(type) ||
      !validDay(date) || !attributes.includes(metric) || !station) continue;
    const valueText=get("ResultMeasureValue");
    const value=valueText!=="" && Number.isFinite(Number(valueText)) ? Number(valueText) : null;
    const unit=get("ResultMeasure/MeasureUnitCode").slice(0,60)||null;
    const qualifier=[get("ResultDetectionConditionText"),get("MeasureQualifierCode")].filter(Boolean).join(" · ").slice(0,180)||null;
    if(value===null && qualifier===null || value!==null && unit===null) continue;
    // Keep multiple samples at the same site on the same date, including different methods/units.
    const id=createHash("sha256").update(JSON.stringify(row)).digest("hex");
    if(seen.has(id)) continue;
    seen.add(id);
    result.push({provider:(get("ProviderName")||"Water Quality Portal").slice(0,80),station,id,date,metric,unit,value,qualifier});
  }
  return result;
}
const usCoast=(site:Site)=>site.latitude>=17 && site.latitude<=72 && site.longitude>=-180 && site.longitude<=-60;
export async function readSurfQuality(db:Database,site:Site,today:string) {
  if(!usCoast(site)) return {status:"not-covered",samples:[]};
  const [y,m,d]=shiftDay(today,-45).split("-");
  try {
    const reply=await getSource(sourceURL(endpoint,{lat:site.latitude,long:site.longitude,within:3,
      startDateLo:m+"-"+d+"-"+y,characteristicName:attributes.join(";"),mimeType:"csv",zip:"no"}),
      12*3_600_000,{timeout:5000,maxBytes:650_000});
    if(!reply.receiptId) throw Error("Unarchived water-quality response.");
    const receiptId=reply.receiptId;
    // Only read the CSV again if the receipt isn't already indexed, including valid empty responses.
    await db.transaction(async client=>{
      const claimed=(await client.query<{receipt_id:string}>(
        "INSERT INTO surf_water_batches(receipt_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING receipt_id",[receiptId])).rows[0];
      if(!claimed) return;
      const samples=parseSurfQuality(reply.body);
      await client.query(`
        INSERT INTO surf_water_samples(provider,station_id,sample_id,sampled_day,metric,unit,value,qualifier,receipt_id)
        SELECT provider,station,id,date,metric,unit,value,qualifier,$1 FROM jsonb_to_recordset($2::jsonb)
        AS s(provider text,station text,id text,date date,metric text,unit text,value double precision,qualifier text)`,
        [receiptId,JSON.stringify(samples)]);
    });
    const result=await db.pool.query<{station:string;date:string;metric:string;unit:string|null;value:number|null;qualifier:string|null}>(`
      SELECT station_id AS station,sampled_day::text AS date,metric,unit,value,qualifier
      FROM surf_water_samples WHERE receipt_id=$1 AND sampled_day<=$2::date ORDER BY sampled_day DESC,station_id,metric,sample_id LIMIT 16`,[receiptId,today]);
    return {status:result.rows.length ? "nearby-samples" : "no-recent-samples",source:"Water Quality Portal",samples:result.rows};
  } catch {return {status:"unavailable",samples:[]};}
}
