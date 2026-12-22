import { beachCatalogFiles,namedIndexedBeaches,nearestIndexedBeach,parseBeachCatalog } from "../marine/beach-catalog.js";
import { MarineCoverageError } from "../marine/providers.js";
import { findSurfTideStation,readSurfAir,readSurfOcean,readSurfScope,readSurfTides,summarizeSurf } from "../marine/surf-domain.js";
import { dateInZone,shiftDay } from "../weather/model.js";
import { boundedBytes } from "../weather/provider-archive-port.js";

type LoadCatalog=()=>Promise<ReturnType<typeof parseBeachCatalog>>;
export function browserSurfCatalog(base:URL,read:typeof fetch):LoadCatalog {
  let pending:ReturnType<LoadCatalog>|undefined;
  return ()=>pending??=Promise.all(beachCatalogFiles.map(async file=>{
    const reply=await read(new URL("surf-catalog/"+file,base),{signal:AbortSignal.timeout(3500)});
    if(!reply.ok || !reply.body) throw Error("Coastal index unavailable.");
    const data=await boundedBytes(reply.body,200_000);
    return parseBeachCatalog(new TextDecoder().decode(data));
  })).then(parts=>parts.flat()).catch(error=>{pending=undefined;throw error;});
}

export async function browserSurfForecast(input:Record<string,string>,load:LoadCatalog) {
  if(input.beachName!==undefined)return {beaches:namedIndexedBeaches(input.beachName,await load(),input.beachState)};
  const point=readSurfScope(input);
  if(!point) throw Object.assign(Error("Choose valid coastal coordinates and a timezone."),{status:400});
  const fallback=()=>null;
  const beach=input.nearest==="1" ? nearestIndexedBeach(point,await load().catch(()=>[])) : null;
  // If there is no matching U.S. beach, try the actual point. The provider
  // parser rejects values from a distant offshore grid cell; no fake beach.
  const site=beach ? readSurfScope(beach) ?? point : point;
  const today=dateInZone(new Date(),site.timezone),days=Array.from({length:7},(_,i)=>shiftDay(today,i));
  const marine=await readSurfOcean(site).catch(error=>{
    if(error instanceof MarineCoverageError) return null;
    throw error;
  });
  const [air,tide]=marine && input.details==="1" ? await Promise.all([
    readSurfAir(site).catch(fallback),
    findSurfTideStation(site).then(station=>station ? readSurfTides(station,shiftDay(today,-1),shiftDay(today,7)) : null).catch(fallback),
  ]) : [null,null];
  const rows=summarizeSurf({days,zone:site.timezone,marine,atmosphere:air,tide});
  const quotedBeach=beach ? {...beach} : null;
  return {days:rows,beach:quotedBeach,source:"Open-Meteo Marine",kind:"offshore-model",stale:Boolean(marine?.stale),
    timezone:site.timezone,retrievedAt:marine?.retrievedAt??null,tideStation:tide?.site.stationName??null,
    status:rows.some(row=>row.waveHeightM!==null) ? "ready" : "no-coverage"};
}
