export type ArchiveFact = {
  kind:"observed"|"forecast"|"estimate"; subject:string; metric:string; value:number|string|boolean;
  unit:string|null; validTime:string; timezone:string|null; issuedAt:string|null; model:string|null; leadDays:number|null;
  grain:"hourly"|"daily"|"instant";
};

const object = (value:unknown): Record<string,unknown> =>
  value && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
const numeric=(v:unknown): v is number => typeof v==="number" && Number.isFinite(v);
const string=(v:unknown) => typeof v==="string" && v.length>0 && v.length<=100 ? v : null;
const instant=(v:unknown) => typeof v==="string" && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v))
  ? new Date(Date.parse(v)).toISOString() : null;
function timestamp(v:unknown) {
  if (numeric(v) && Math.abs(v)<4e9) return new Date(v*1000).toISOString();
  if (typeof v!=="string" || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(v)) return null;
  const date = v.slice(0,10);
  return Number.isFinite(Date.parse(v)) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date ? v : null;
}
const supported = new Set(["api","previous-runs-api","archive-api","single-runs-api","historical-forecast-api","marine-api","air-quality-api"]);
export function extractOpenMeteo(url:URL, payload:unknown): ArchiveFact[] | null {
  const host=url.hostname.slice(0,-".open-meteo.com".length);
  if (!url.hostname.endsWith(".open-meteo.com") || !supported.has(host) ||
      !/^\/v1\/(?:forecast|archive|marine|air-quality)$/.test(url.pathname)) return null;
  const roots=Array.isArray(payload) ? payload : [payload];
  const kind=host==="archive-api" ? "estimate" : "forecast";
  const defaultModels=(url.searchParams.get("models") ?? url.searchParams.get("model") ?? "")
    .split(",").filter(m=>/^[a-z0-9_]{1,80}$/.test(m)).sort((a,b)=>b.length-a.length);
  const facts:ArchiveFact[]=[];
  for (const [i,value] of roots.entries()) {
    const source=object(value);
    const lat = (url.searchParams.get("latitude")?.split(",")[i] ?? source.latitude);
    const lon = (url.searchParams.get("longitude")?.split(",")[i] ?? source.longitude);
    if (lat==null || lon==null || !/^-?\d{1,3}(?:\.\d+)?$/.test(String(lat)) || !/^-?\d{1,3}(?:\.\d+)?$/.test(String(lon)) ||
      Math.abs(Number(lat))>90 || Math.abs(Number(lon))>180) continue;
    const subject="point:"+Number(lat)+","+Number(lon);
    const timezone=string(source.timezone) ?? string(url.searchParams.get("timezone"));
    const issuedAt=instant(source.issued_at ?? source.issue_time);
    for(const group of ["hourly","daily","current","minutely_15"] as const) {
      const rows=object(source[group]), units=object(source[group+"_units"]);
      const times=Array.isArray(rows.time) ? rows.time : group==="current" ? [rows.time] : [];
      for(const [key,raw] of Object.entries(rows)) {
        if (["time","interval"].includes(key) || !/^[a-z0-9_]{1,160}$/.test(key)) continue;
        const suffix=defaultModels.find(m=>key.endsWith("_"+m));
        const original=suffix ? key.slice(0,-suffix.length-1) : key;
        const lead=/_previous_day([1-9])$/.exec(original);
        const metric=lead ? original.slice(0,lead.index) : original;
        const values=Array.isArray(raw) ? raw : group==="current" ? [raw] : [];
        for(const [j,v] of values.entries()) {
          if (!numeric(v) && typeof v!=="boolean" && !string(v)) continue;
          const at=timestamp(times[j]);
          if (!at) continue;
          facts.push({kind,subject,metric,value:v as ArchiveFact["value"],unit:string(units[key]),validTime:at,timezone,issuedAt,
            model:suffix ?? (defaultModels.length===1 ? defaultModels[0]! : null),
            leadDays:lead ? Number(lead[1]) : null,grain:group==="daily" ? "daily" : group==="hourly" ? "hourly" : "instant"});
          if(facts.length>220_000) throw new Error("Archive contains too many values for one pass");
        }
      }
    }
  }
  return facts;
}
