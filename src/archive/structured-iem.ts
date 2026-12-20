import type { ArchiveFact } from "./structured-open-meteo.js";

const units:Record<string,string>={tmpc:"°C",tmpf:"°F",dwpc:"°C",dwpf:"°F",sknt:"kn",gust:"kn",
  p01i:"in",vsby:"mi",relh:"%",alti:"inHg",mslp:"hPa",drct:"degree"};
const csv = (line:string) => line.match(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)
  ?.map((field,i)=> (i ? field.slice(1) : field).replace(/^"(.*)"$/,"$1").replaceAll('""','"')) ?? [];

/** IEM's saved ASOS reports are observations at their original sample times. */
export function extractIem(url:URL,text:string): ArchiveFact[]|null {
  if(url.origin!=="https://mesonet.agron.iastate.edu" || url.pathname!=="/cgi-bin/request/asos.py") return null;
  const lines=text.split(/\r?\n/);
  const index=lines.findIndex(line=>line.startsWith("station,valid,"));
  if(index<0) throw new Error("ASOS response has no CSV header");
  const columns=csv(lines[index]!);
  const requested=new Set(url.searchParams.getAll("station").flatMap(value=>value.split(",")));
  const timezone=url.searchParams.get("tz");
  const facts:ArchiveFact[]=[];
  for(const line of lines.slice(index+1)) {
    if(!line || line.startsWith("#")) continue;
    const row=csv(line), station=row[0], raw=row[1];
    if(!station || !/^[A-Z0-9]{3,12}$/.test(station) || (requested.size && !requested.has(station)) ||
      !raw || !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d)?$/.test(raw)) continue;
    const validTime=raw.replace(" ","T");
    if(!Number.isFinite(Date.parse(validTime+"Z")) || new Date(raw.slice(0,10)+"T00:00Z").toISOString().slice(0,10)!==raw.slice(0,10)) continue;
    for(let i=2;i<columns.length;i++) {
      const metric=columns[i], item=row[i]?.trim();
      if(!metric || !/^[a-z][a-z0-9_]{0,63}$/.test(metric) || !item || /^(?:m|null|nan)$/i.test(item)) continue;
      const value=/^-?\d+(?:\.\d+)?$/.test(item) ? Number(item) : item;
      if(typeof value==="number" && !Number.isFinite(value)) continue;
      facts.push({kind:"observed",subject:station,metric,value,unit:units[metric] ?? null,validTime,timezone,
        issuedAt:null,model:null,leadDays:null,grain:"instant"});
      if(facts.length>220_000) throw new Error("Archive contains too many values for one pass");
    }
  }
  return facts;
}
