import { displayWeatherTemperature, weatherTemperatureSuffix } from "./weather-units.js";
const finite=Number.isFinite;
const dateLabel=(date,opts)=>new Intl.DateTimeFormat(undefined,{...opts,timeZone:"UTC"}).format(new Date(date+"T12:00:00Z"));
const dayKey=value=>typeof value==="string" && /^\d{4}-\d\d-\d\d$/.test(value) && !isNaN(Date.parse(value));
const f=(value,unit,convert=x=>x)=>finite(value) ? new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(convert(value))+unit : "—";
const feet=m=>f(m," ft",v=>v*3.280839895);
const temperature=c=>f(c,"°"+weatherTemperatureSuffix(),displayWeatherTemperature);
const knots=ms=>f(ms," kt",v=>v*1.943844492);
const compass=deg=>finite(deg) ? ["N","NE","E","SE","S","SW","W","NW"][((Math.round(deg/45)%8)+8)%8] : "";
const node=(tag,cls,label)=>{
  const item=document.createElement(tag);
  if(cls) item.className=cls;
  if(label) item.textContent=label;
  return item;
};
function crest(height){
  const ns="http://www.w3.org/2000/svg", svg=document.createElementNS(ns,"svg");
  svg.setAttribute("viewBox","0 0 64 36");svg.setAttribute("aria-hidden","true");
  const path=document.createElementNS(ns,"path");
  const top=finite(height) ? 22-Math.min(15,height*3) : 23;
  path.setAttribute("d",`M0 29 C17 31 22 ${top} 38 ${top} Q49 ${top} 57 ${top+9} Q44 ${top+5} 44 22 Q48 29 64 27 V36 H0Z`);
  svg.append(path);
  return svg;
}

/** One compact coastal grid, with real forecast days only (never a synthetic observations row). */
export function mountSurfGrid(root, read){
  let active=null, selected=null, response=null, lookup=null, enriching=false;
  const cache=new Map();
  const ttl=10*60_000;
  const available=response=>response?.days?.some(day=>finite(day.waveHeightM));
  const key=(place,nearest)=>[place.latitude.toFixed(3),place.longitude.toFixed(3),place.timezone,nearest].join("/");
  function paint(status,retry=false){
    const restore=document.activeElement?.closest?.(".surf-grid-day")?.dataset.date;
    const days=(Array.isArray(response?.days) ? response.days : []).filter(row=>dayKey(row?.date)).slice(0,7);
    const day=days.find(row=>row.date===selected) ?? days.find(row=>finite(row.waveHeightM)) ?? days[0];
    const hasWaves=days.some(row=>finite(row.waveHeightM));
    const header=node("header","surf-grid-title");
    const title=node("div","surf-grid-location");
    const beach=response?.beach;
    title.append(node("h2","",beach?.name ?? "Surf"));
    if (beach?.name) title.append(node("small","surf-grid-beach-offset",
      [beach.state,finite(beach.distanceKm) ? (beach.distanceKm<1.6 ? "Under 1 mi" : Math.round(beach.distanceKm*.621371)+" mi")+" away" : ""].filter(Boolean).join(" · ")));
    if(hasWaves) {
      const headline=node("div","surf-grid-peak");
      const main=node("div");
      main.append(node("strong","",feet(day.waveHeightM)),node("small","",[
        f(day.wavePeriodS," s"),compass(day.waveDirectionDeg)].filter(v=>v && v!=="—").join(" · ") || "—"));
      headline.append(crest(day.waveHeightM),main);
      header.append(title,headline);
    } else header.append(title);
    root.replaceChildren(header);
    if(!hasWaves){
      const notice=node("div","surf-grid-notice");
      const copy=node("p","surf-grid-status",status ?? (beach?.name ? "No wave data near this beach." : "No wave data here. Try a coastal location."));
      copy.setAttribute("role","status");
      notice.append(copy);
      if(retry) {
        const button=node("button","surf-grid-samples","Retry");
        button.type="button";button.onclick=()=>start(lookup,true);notice.append(button);
      } else if(!status) {
        const button=node("button","surf-grid-samples","Change location");
        button.type="button";button.onclick=()=>document.getElementById("home-places-open")?.click();notice.append(button);
      }
      root.append(notice);
      return;
    }
    selected=day.date;
    const week=node("div","surf-grid-week");
    week.setAttribute("role","group");week.setAttribute("aria-label","Forecast dates");
    for(const row of days){
      const button=node("button","surf-grid-day");
      button.type="button";button.dataset.date=row.date;
      button.setAttribute("aria-pressed",String(row===day));
      button.setAttribute("aria-label",dateLabel(row.date,{weekday:"long",month:"short",day:"numeric"})+
        (finite(row.waveHeightM)?", "+feet(row.waveHeightM):", wave height unavailable"));
      const date=node("time","",dateLabel(row.date,{weekday:"short",day:"numeric"}));date.dateTime=row.date;
      button.append(date,crest(row.waveHeightM),node("strong","",feet(row.waveHeightM)),node("small","",f(row.wavePeriodS," s")));
      button.onclick=()=>{selected=row.date;paint();root.querySelector(`[data-date="${row.date}"]`)?.focus({preventScroll:true});};
      week.append(button);
    }
    root.append(week);
    if (restore) week.querySelector(`[data-date="${restore}"]`)?.focus({preventScroll:true});
    const attrs=node("dl","surf-grid-details");
    attrs.setAttribute("aria-label",dateLabel(day.date,{weekday:"long",month:"long",day:"numeric"})+" conditions");
    const facts=[
      ["Primary swell",[feet(day.swellHeightM),f(day.swellPeriodS," s")].filter(v=>v!=="—").join(" at ")],
      ["Wave direction",compass(day.waveDirectionDeg)],
      ["Sea surface",temperature(day.seaSurfaceTemperatureC)],
      ["Air high",temperature(day.airTemperatureC)],
      ["Wind",[compass(day.windDirectionDeg),finite(day.windSpeedMs)?knots(day.windSpeedMs):"",finite(day.gustMs)?"gusts "+knots(day.gustMs):""].filter(Boolean).join(" ")],
      ["Tides · MLLW",[finite(day.tideLowM)?feet(day.tideLowM)+" low":"",finite(day.tideHighM)?feet(day.tideHighM)+" high":""].filter(Boolean).join(" / ")],
      ["Sea level · MSL",finite(day.seaLevelMslM)?feet(day.seaLevelMslM)+" MSL":"—"],
    ];
    for(const [name,value] of facts){
      const item=node("div");
      item.append(node("dt","",name),node("dd","",value || "—"));
      attrs.append(item);
    }
    root.append(attrs);
    if (enriching && !facts.some(([name,value])=>name==="Wind"&&value)) {
      const loading=node("small","surf-grid-source","Loading wind and tides…");
      loading.setAttribute("role","status");
      root.append(loading);
    }
    const quality=response.waterQuality;
    const samples=Array.isArray(quality?.samples) ? quality.samples.filter(sample=>dayKey(sample?.date)).slice(0,16) : [];
    const footer=node("div","surf-grid-foot");
    footer.append(node("small","surf-grid-source",[response.source || "Marine forecast","Offshore, not breaking waves",response.stale?"Saved data":"",
      day.tideStation || response.tideStation ? "Tides: "+(day.tideStation || response.tideStation) : ""
    ].filter(Boolean).join(" · ")));
    if(samples.length) {
      const button=node("button","surf-grid-samples","Water samples · "+samples.length); button.type="button";
      const dialog=node("dialog","surf-grid-quality"); dialog.setAttribute("aria-label","Nearby water samples");
      const heading=node("header"); const close=node("button","surf-grid-samples","Close"); close.type="button";
      close.onclick=()=>dialog.close();
      heading.append(node("h3","","Nearby water samples"),close);
      dialog.append(heading,node("p","","Dated samples from nearby sites, not a beach closure feed or a safety rating."));
      const list=node("ul");
      for(const sample of samples){
        const item=node("li");
        const value=finite(sample.value) ? f(sample.value,sample.unit ? " "+sample.unit : "") : "Not quantified";
        item.append(node("strong","",sample.metric+" · "+value),node("small","",
          [sample.date,sample.station,sample.qualifier].filter(Boolean).join(" · ")));
        list.append(item);
      }
      dialog.append(list);
      const link=node("a","","Water Quality Portal"); link.href="https://www.waterqualitydata.us/";link.target="_blank";link.rel="noopener noreferrer"; dialog.append(link);
      button.onclick=()=>dialog.showModal(); footer.append(button); root.append(dialog);
    } else {
      footer.append(node("small","surf-grid-source",quality?.status==="no-recent-samples"
        ? "No recent marine samples found" : "Water quality & clarity not verified"));
    }
    root.append(footer);
  }
  function remember(cacheKey,data,details) {
    cache.delete(cacheKey);
    cache.set(cacheKey,{data,details,at:Date.now()});
    if (cache.size>12) cache.delete(cache.keys().next().value);
  }
  function start(options,refresh=false) {
    if (!options) return;
    active?.abort();
    const controller=new AbortController();
    active=controller; lookup=options; selected=options.date;
    const cacheKey=key(options.place,options.nearest);
    const saved=refresh ? null : cache.get(cacheKey);
    const fresh=saved && Date.now()-saved.at<ttl;
    response=fresh ? saved.data : options.fallback ?? (saved?.data ? {...saved.data,stale:true} : null);
    root.hidden=false;enriching=false;
    paint(options.nearest ? "Finding nearby waves…" : "Loading waves…");
    if (fresh && saved.details) return;
    void (async()=>{
      try {
        if (!fresh) {
          const data=await read(controller.signal,options.place,options.nearest,false);
          if(controller.signal.aborted)return;
          if(available(data) || !available(response)) response=data;
          if(available(data)) remember(cacheKey,data,false);
        }
        if(!available(response)) {
          paint(response?.status==="unavailable" ? "Couldn’t load waves right now." : undefined,response?.status==="unavailable");
          return;
        }
        enriching=true;
        paint();
        const detail=await read(controller.signal,options.place,options.nearest,true);
        if(controller.signal.aborted)return;
        enriching=false;
        if(available(detail)) {
          response=detail;
          remember(cacheKey,detail,true);
        }
        paint();
      } catch {
        if(controller.signal.aborted)return;
        enriching=false;
        paint("Couldn’t load waves right now.",true);
      }
    })();
  }
  return {
    open(date,fallback,nearest,place){
      if (place) start({date,fallback,nearest,place});
    },
    close(){
      active?.abort();active=null;lookup=null;root.hidden=true;root.replaceChildren();
    },
  };
}
