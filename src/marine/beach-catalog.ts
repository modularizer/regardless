import { distanceKm,type Point } from "./providers.js";

type CatalogBeach = {id:string;name:string;state:string; start:Point;end:Point};
const zoneByState:Record<string,string>={
  AK:"America/Anchorage",AS:"Pacific/Pago_Pago",CA:"America/Los_Angeles",GU:"Pacific/Guam",
  HI:"Pacific/Honolulu",MP:"Pacific/Saipan",OR:"America/Los_Angeles",WA:"America/Los_Angeles",
  PR:"America/Puerto_Rico",VI:"America/St_Thomas",ST:"America/St_Thomas",AL:"America/Chicago",
  LA:"America/Chicago",MS:"America/Chicago",TX:"America/Chicago",
};
const east="America/New_York";
export const beachCatalogFiles=["pacific.tsv","atlantic.tsv","gulf-and-islands.tsv"] as const;
export function parseBeachCatalog(text:string):CatalogBeach[] {
  return text.split("\n").flatMap(line=>{
    const [state,id,source,a,b,c,d]=line.trim().split("\t");
    if (!state || !/^[A-Z]{2}$/.test(state) || !id || !source || !a || !b || !c || !d) return [];
    const [lat1,lon1,lat2,lon2]=[a,b,c,d].map(Number) as [number,number,number,number];
    if (![lat1,lon1,lat2,lon2].every(Number.isFinite) || Math.abs(lat1)>90 || Math.abs(lat2)>90 || Math.abs(lon1)>180 || Math.abs(lon2)>180) return [];
    const name=source===source.toUpperCase() ? source.toLowerCase().replace(/(^|[\s-])\p{L}/gu,m=>m.toUpperCase()) : source;
    return [{state,id,name,start:{latitude:lat1,longitude:lon1},end:{latitude:lat2,longitude:lon2}}];
  });
}
const wrap=(longitude:number)=>((longitude+540)%360)-180;
function nearestOnBeach(origin:Point,beach:CatalogBeach):Point {
  const {start,end}=beach;
  if(distanceKm(start,end)>50) return distanceKm(origin,start)<=distanceKm(origin,end) ? start : end;
  const ratio=Math.cos(origin.latitude*Math.PI/180);
  const x=wrap(start.longitude-origin.longitude)*ratio;
  const y=start.latitude-origin.latitude;
  const dlon=wrap(end.longitude-start.longitude);
  const dx=dlon*ratio, dy=end.latitude-start.latitude;
  const scale=dx*dx+dy*dy;
  if(scale===0) return start;
  const t=Math.min(1,Math.max(0,-(x*dx+y*dy)/scale));
  return {latitude:start.latitude+t*dy,longitude:wrap(start.longitude+t*dlon)};
}
export function nearestFromCatalog(origin:Point,beaches:CatalogBeach[]) {
  let best:null | (Point & {name:string;state:string;id:string;distanceKm:number;timezone:string})=null;
  for(const beach of beaches){
    const point=nearestOnBeach(origin,beach),distance=distanceKm(origin,point);
    if(best && distance>=best.distanceKm) continue;
    // Most Florida beaches use Eastern time; northwestern Panhandle shore is Central.
    const timezone=beach.state==="FL" && point.longitude<=-85.4 && point.latitude>=29.75 ? "America/Chicago"
      : beach.state==="AK" && (point.longitude<=-169 || point.longitude>0) && point.latitude<54 ? "America/Adak"
      : zoneByState[beach.state] ?? east;
    best={...point,name:beach.name,state:beach.state,id:beach.id,distanceKm:distance,timezone};
  }
  return best;
}
export function nearestIndexedBeach(origin:Point, beaches:CatalogBeach[]) {
  const beach=nearestFromCatalog(origin,beaches);
  // Do not present a transoceanic U.S. suggestion as nearby outside the catalog footprint.
  return !beach || beach.distanceKm>1500 ? null : {...beach,distanceKm:Math.round(beach.distanceKm*10)/10};
}


/** Exact public beach names, with only generic catalog suffixes optional. */
export function namedIndexedBeaches(raw:unknown,beaches:CatalogBeach[],state?:unknown) {
  if(typeof raw!=="string" || raw.length>80 || !/^\p{L}[\p{L}\p{M} .’'()-]+$/u.test(raw.trim()))return [];
  if(state!==undefined && (typeof state!=="string" || !/^[a-z]{2}$/i.test(state)))return [];
  const normalize=(name:string)=>name.normalize("NFKD").toLowerCase().replace(/\p{M}/gu,"")
    .replace(/[^a-z0-9]+/g," ").trim();
  const label=normalize(raw), short=(value:string)=>value.replace(/\s+(?:public beach|state beach|beach)$/,"");
  if(short(label).length<3)return [];
  const candidates=beaches.filter(row=>!state || row.state===String(state).toUpperCase());
  const exact=candidates.filter(row=>normalize(row.name)===label);
  const matches=exact.length ? exact : candidates.filter(row=>short(normalize(row.name))===short(label));
  const seen=new Set<string>();
  return matches.flatMap(beach=>{
    if(seen.has(beach.id))return [];
    seen.add(beach.id);
    const midpoint={latitude:(beach.start.latitude+beach.end.latitude)/2,
      longitude:wrap(beach.start.longitude+wrap(beach.end.longitude-beach.start.longitude)/2)};
    const point=nearestFromCatalog(midpoint,[beach]);
    return point ? [{...point,region:beach.state,country:"United States"}] : [];
  }).slice(0,8);
}
