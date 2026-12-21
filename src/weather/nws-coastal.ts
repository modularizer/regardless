/** Preserve official coastal forecasts and active hazards for the requested local day. */
import { record } from "./model.js";
import { getSource } from "./upstream.js";

const oregonMarine = [
  ["PZZ251","Cape Shoalwater to Cape Falcon"],
  ["PZZ252","Cape Falcon to Cape Foulweather"],
  ["PZZ253","Cape Foulweather to Florence"],
  ["PZZ350","Florence to Cape Blanco"],
  ["PZZ356","Cape Blanco to Point St. George"],
] as const;
const oregonBeaches = ["ORZ101","ORZ102","ORZ103","ORZ021","ORZ022"];
const weekdays = ["SUN","MON","TUE","WED","THU","FRI","SAT"];
const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const dayString = (time: number) => new Date(time).toISOString().slice(0,10);
const DAY=86_400_000;
const zoneOrigin="https://tgftp.nws.noaa.gov/data/forecasts/marine/coastal/pz/";
const alertOrigin="https://api.weather.gov/alerts/active";
const oneLine=(value: string)=>value.replace(/\s+/g," ").trim();
export function coastalPeriods(body: string,date: string) {
  const issue=/^\d{1,4}\s+[AP]M \w{2,5} (?:Sun|Mon|Tue|Wed|Thu|Fri|Sat) (\w{3}) (\d{1,2}) (\d{4})\s*$/im.exec(body);
  if (!issue) return [];
  const month=months.findIndex(name=>name.toLowerCase()===issue[1]?.toLowerCase());
  if (month<0) return [];
  const issued=Date.UTC(Number(issue[3]),month,Number(issue[2]));
  const text=(body.split(/[\r\n](?:\$\$|&&)\s*(?=[\r\n]|$)/,1)[0] ?? "");
  const periods=[...text.matchAll(/^\.([A-Z][A-Z ]{1,25})\.{3}\s*([\s\S]*?)(?=^\.[A-Z][A-Z ]{1,25}\.{3}|$(?![\s\S]))/gm)];
  let cursor=issued;
  return periods.flatMap((match)=>{
    const period=oneLine(match[1] ?? "");
    const weekday=weekdays.indexOf(period.split(" ")[0] ?? "");
    if (weekday>=0) {
      cursor+=((weekday-new Date(cursor).getUTCDay()+7)%7)*DAY;
    } else if (!/^(?:REST OF )?(?:TODAY|TONIGHT|THIS (?:MORNING|AFTERNOON|EVENING))$/.test(period)) return [];
    if (dayString(cursor)!==date) return [];
    const forecast=oneLine(match[2] ?? "").slice(0,900);
    return forecast ? [{period,forecast}] : [];
  });
}
export function coastalAlerts(body:string,date:string,checkedAt:Date) {
  const parsed=record(JSON.parse(body));
  if(!Array.isArray(parsed?.features)) throw new Error("Invalid NWS alert feed.");
  const tz=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"});
  const local=(time: string)=>tz.format(new Date(time));
  const marine=new Set<string>(oregonMarine.map(x=>x[0])), beach=new Set(oregonBeaches);
  const seen=new Set<string>();
  return parsed.features.flatMap((feature)=>{
    const p=record(record(feature).properties);
    if(!p || p.status!=="Actual" || typeof p.id!=="string" || seen.has(p.id) || typeof p.event!=="string") return [];
    const affected=Array.isArray(p.affectedZones)?p.affectedZones.flatMap(x=>typeof x==="string" ? [x.split("/").pop() ?? ""] : []):[];
    const onWater=affected.some(zone=>marine.has(zone)) && /seas|marine|small craft|storm warning|gale|hurricane|freezing spray/i.test(p.event);
    const onBeach=affected.some(zone=>beach.has(zone)) && /(?:surf|beach|coastal flood|tsunami)/i.test(p.event);
    if(!onWater && !onBeach) return [];
    const dateOrNull=(x:unknown)=>typeof x==="string" && Number.isFinite(Date.parse(x)) ? x : null;
    const start=dateOrNull(p.onset) ?? dateOrNull(p.effective);
    const stop=dateOrNull(p.ends) ?? dateOrNull(p.expires);
    if(!start || !stop || Date.parse(stop)<=checkedAt.getTime() || local(start)>date || local(new Date(Date.parse(stop)-1).toISOString())<date) return [];
    seen.add(p.id);
    const headline=typeof p.headline==="string"?oneLine(p.headline).slice(0,280):"";
    const hazard=typeof p.description==="string" ? /^\*?\s*WHAT(?:\.\.\.|:)\s*([\s\S]*?)(?=\n\s*\*|$)/im.exec(p.description)?.[1] : null;
    return [{event:p.event.slice(0,100),area:typeof p.areaDesc==="string"?oneLine(p.areaDesc).slice(0,280):"",kind:onBeach?"beach":"marine",headline,hazard:hazard?oneLine(hazard).slice(0,360):"",start,stop}];
  }).slice(0,18);
}
export async function readOfficialCoastal(region:string,date:string) {
  if(region!=="oregon-coast" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
    dayString(Date.parse(date))!==date) throw new Error("Unsupported coast or date.");
  const zonesWork = Promise.all(oregonMarine.map(async ([id,name])=>{
    const url=new URL(id.toLowerCase()+".txt",zoneOrigin);
    try {
      const response=await getSource(url,10*60_000,{timeout:4500,maxBytes:48_000});
      return {id,name,url:url.href,retrievedAt:response.retrievedAt,stale:response.stale===true,periods:coastalPeriods(response.body,date)};
    } catch { return {id,name,url:url.href,periods:null}; }
  }));
  const checkedAt=new Date();
  const url=new URL(alertOrigin);
  url.searchParams.set("zone",[...oregonMarine.map(x=>x[0]),...oregonBeaches].join(","));
  let alerts:ReturnType<typeof coastalAlerts>|null=null;
  let alertsRetrievedAt:string|undefined;
  try {
    const response=await getSource(url,3*60_000,{timeout:4500,maxBytes:800_000,accept:"application/geo+json"});
    if(!response.stale) {
      alerts=coastalAlerts(response.body,date,checkedAt);
      alertsRetrievedAt=response.retrievedAt;
    }
  } catch { /* A provider failure is not evidence of no advisory. */ }
  return {date,zones:await zonesWork,alerts,alertsRetrievedAt,alertsUrl:url.href};
}
