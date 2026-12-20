import { displayWeatherTemperature, weatherTemperatureSuffix } from "./weather-units.js";
const finite=Number.isFinite;
const dateLabel=(date,opts)=>new Intl.DateTimeFormat(undefined,{...opts,timeZone:"UTC"}).format(new Date(date+"T12:00:00Z"));
const dayKey=value=>typeof value==="string" && /^\d{4}-\d\d-\d\d$/.test(value) && !isNaN(Date.parse(value));
const f=(value,unit,convert=x=>x)=>finite(value) ? new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(convert(value))+unit : "—";
const feet=m=>f(m," ft",v=>v*3.280839895);
const temperature=c=>f(c,"°"+weatherTemperatureSuffix(),displayWeatherTemperature);
const mph=ms=>f(ms," mph",v=>v*2.236936292);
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
  let active=null, selected=null, response=null;
  function paint(status){
    const header=node("header","surf-grid-title");
    const title=node("div");
    const beach=response?.beach;
    title.append(node("h2","",beach?.name ? beach.name : "Surf forecast"),
      node("p","",response?.kind==="beach-break" ? "Beach-break forecast" : "Offshore wave model · not breaking surf"+(response?.stale ? " · Saved forecast" : "")));
    if(beach?.name) title.append(node("small","surf-grid-beach-offset",
      [beach.state,finite(beach.distanceKm) ? (beach.distanceKm<1.6 ? "Less than a mile" : Math.round(beach.distanceKm*.621371)+" mi")+" away in a straight line" : "",
        "Nearest indexed coastal beach"].filter(Boolean).join(" · ")));
    header.append(title,crest(3));
    root.replaceChildren(header);
    const days=(Array.isArray(response?.days) ? response.days : []).filter(row=>dayKey(row?.date)).slice(0,10);
    if(!days.some(row=>finite(row.waveHeightM))){
      root.append(node("p","surf-grid-status",status ?? (response?.status==="no-indexed-beach"
        ? "No nearby beach in the U.S. coastal index. Choose a coastal place."
        : beach?.name ? "No offshore forecast available for this beach." : "No marine forecast available for this point. Try a coastal location.")));
      return;
    }
    const day=days.find(row=>row.date===selected) ?? days.find(row=>finite(row.waveHeightM)) ?? days[0];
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
    if(days[0]!==day) requestAnimationFrame(()=>{
      const button=week.querySelector('[aria-pressed="true"]');
      if(button && button.offsetLeft+button.offsetWidth>week.clientWidth) week.scrollLeft=button.offsetLeft+button.offsetWidth-week.clientWidth;
    });
    const attrs=node("dl","surf-grid-details");
    attrs.setAttribute("aria-label",dateLabel(day.date,{weekday:"long",month:"long",day:"numeric"})+" conditions");
    const facts=[
      ["Primary swell",[feet(day.swellHeightM),f(day.swellPeriodS," s")].filter(v=>v!=="—").join(" at ")],
      ["Wave direction",compass(day.waveDirectionDeg)],
      ["Sea surface",temperature(day.seaSurfaceTemperatureC)],
      ["Air high",temperature(day.airTemperatureC)],
      ["Wind",[compass(day.windDirectionDeg),finite(day.windSpeedMs)?mph(day.windSpeedMs):"",finite(day.gustMs)?"gusts "+mph(day.gustMs):""].filter(Boolean).join(" ")],
      ["Station tides · MLLW",[finite(day.tideLowM)?feet(day.tideLowM)+" low":"",finite(day.tideHighM)?feet(day.tideHighM)+" high":""].filter(Boolean).join(" / ")],
      ["Modeled sea level",finite(day.seaLevelMslM)?feet(day.seaLevelMslM)+" MSL":"—"],
    ];
    for(const [name,value] of facts){
      const item=node("div");
      item.append(node("dt","",name),node("dd","",value || "—"));
      attrs.append(item);
    }
    root.append(attrs);
    const quality=response.waterQuality;
    const samples=Array.isArray(quality?.samples) ? quality.samples.filter(sample=>dayKey(sample?.date)).slice(0,16) : [];
    const footer=node("div","surf-grid-foot");
    footer.append(node("small","surf-grid-source",[response.source || "Marine forecast",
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
  return {
    open(date,fallback,nearest=false){
      active?.abort();
      const controller=new AbortController();
      active=controller;selected=date;response=null;
      root.hidden=false;
      if(fallback) response=fallback;
      paint(nearest ? "Finding your nearest coastal beach…" : "Loading marine forecast…");
      void Promise.resolve().then(()=>read(controller.signal,nearest)).then(data=>{
        if(controller.signal.aborted)return;
        if(data?.days?.some(day=>finite(day.waveHeightM)) || !fallback) response=data;
        paint(data?.status==="unavailable" && !data?.beach ? "Marine forecast unavailable." : undefined);
      }).catch(()=>{if(!controller.signal.aborted)paint("Couldn’t load the marine forecast. Try again.");});
    },
    close(){
      active?.abort();active=null;root.hidden=true;root.replaceChildren();
    },
  };
}
