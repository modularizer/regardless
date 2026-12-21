import { marineRegion } from "./marine-regions.js";
/** Materialize the allowlisted weather views using the same data reads and renderers as the main card. */
import { splitAskSequence } from "./home-ask-intent.js";
import { moonGraphic, phaseTitle } from "./sky.js";
import { dateText, temp } from "./same-date-weather.js";
import { dailyCellPreview, hasWeatherReading, renderWeatherPreview } from "./home-weather-preview.js";
import { askLocationPrefix, formatAskCardPath, resolveWeatherDate } from "./weather-path.js";

import { filterSummary, parseWeatherSearch, searchStepSummary } from "./weather-search.js";

const metrics = { temperature: "Temperature", rain: "Rain", snow: "Snow", wind: "Wind" };
const skyFields={
  sunrise:["Sunrise","sunriseAt"],sunset:["Sunset","sunsetAt"],"first-light":["First light","civilDawnAt"],
  "last-light":["Last light","civilDuskAt"],moonrise:["Moonrise","moonriseAt"],moonset:["Moonset","moonsetAt"],
  "night-sky":["Night sky",null],
};
const heading = {
  day: "Day overview",
  marine: "Offshore waves",
  history: "Forecast history",
  years: "Past years",
  forecast: "Forecast grid",
  search: "Weather search",
};
const skyScenes={sunrise:"sunrise",sunset:"sunset","first-light":"dawn","last-light":"bluehour",
  moonrise:"night",moonset:"night","night-sky":"night"};
const skyLinks=["first-light","sunrise","sunset","last-light","night-sky"];
export const askDayLabel = (date) => dateText(date, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

export function askViewLabel(card) {
  const title = card.view === "sky" ? skyFields[card.event]?.[0] : card.view === "search" && card.path === "/last-snow" ? "Last snowfall" :
    card.view === "chart"
      ? (metrics[card.metric] ?? "Weather") + " by hour"
      : card.view === "archive"
        ? card.lead + (card.lead === 1 ? " day out" : " days out")
        : heading[card.view];
  return card.date ? title + " · " + askDayLabel(card.date) : title;
}

export function appendMatchWeather(card, effect) {
  if (!effect) return;
  if (effect==="wave") {
    const scene=document.createElementNS("http://www.w3.org/2000/svg","svg");
    scene.classList.add("ask-ocean-art");
    scene.setAttribute("viewBox","0 0 360 120");
    scene.setAttribute("preserveAspectRatio","xMidYMax slice");
    scene.setAttribute("aria-hidden","true");
    for(const d of [
      "M-36 95C25 128 83 110 139 89S219 68 255 79s81 26 144-23v94H-36Z",
      "M-36 104C26 87 96 130 169 105S257 67 298 84s87-5 101-8v74H-36Z",
      "M-36 117C29 140 90 109 156 114s103 14 149-3 67-30 94-23v62H-36Z",
    ]) {
      const wave=document.createElementNS(scene.namespaceURI,"path");
      wave.setAttribute("d",d);
      scene.append(wave);
    }
    card.append(scene);
    return;
  }
  const scene = document.createElement("span");
  scene.className = "home-ask-match-weather";
  scene.dataset.weather = effect;
  scene.setAttribute("aria-hidden","true");
  const particles = effect === "wind"
    ? [[14,20,21,-1],[48,39,14,-2.5],[18,65,34,-3.8],[63,79,15,-.5]]
    : [[10,15,3,-1.1],[29,38,2,-.4],[47,8,4,-2.2],[74,24,3,-3.1],[90,54,4,-1.4],[64,63,2,-2.9],
      [35,79,4,-1.5],[18,62,3,-3.8],[87,84,2,-.8],[56,49,3,-4.2],[78,6,2,-2.7],[94,31,3,-1.8]];
  for (const [index,[x,y,size,delay]] of particles.entries()) {
    const piece = document.createElement("i");
    piece.style.setProperty("--particle-x",x + "%");
    piece.style.setProperty("--particle-y",y + "%");
    piece.style.setProperty("--particle-size",size + "px");
    piece.style.setProperty("--particle-delay",delay + "s");
    if (effect === "snow" && [0,2,4,6,8,10].includes(index)) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
      const arms = document.createElementNS(svg.namespaceURI,"path");
      svg.setAttribute("viewBox","0 0 16 16");
      arms.setAttribute("d","M8 1v14M2 4.5l12 7M2 11.5l12-7M6.5 3.5 8 5l1.5-1.5M6.5 12.5 8 11l1.5 1.5M3.6 5.5l.5 2 2 .3m6.3 2.7-.5-2-2-.3M3.6 10.5l.5-2 2-.3m6.3-2.7-.5 2-2 .3");
      svg.append(arms);
      piece.className = "home-ask-snow-crystal";
      piece.style.setProperty("--particle-size", (size + 7) + "px");
      piece.append(svg);
    }
    scene.append(piece);
  }
  card.append(scene);
}
const sequenceLabels = {
  "forecast-history": "Forecast history",
  "measurements": "Station measurements",
  "hourly-readings": "Hourly station readings",
  "past-years": "Past years comparison",
};

/** Execute only the two supported read-only steps; a missing result doesn't become today's date. */
export async function executeAskCard(card, { open, signal, onStep }) {
  const sequence = card.view === "search" && splitAskSequence(card.path);
  if (!sequence) return open(card, signal);
  signal.throwIfAborted();
  const first = await open({ ...card, path: sequence.path }, signal);
  signal.throwIfAborted();
  const matched = first?.answer?.date;
  const date = typeof matched === "string" && /^\d{4}-\d\d-\d\d$/.test(matched) && resolveWeatherDate(matched, matched);
  const outcome = first?.answer?.message ?? "No matching date was returned.";
  const label = sequenceLabels[sequence.next];
  if (!date) return { ...first, answer: { ...first?.answer, message: outcome + " I didn’t open " + label.toLowerCase() + " without a matching date." } };
  onStep?.(label, date);
  signal.throwIfAborted();
  const place = first.card.location ? { location: first.card.location } : {};
  const next = sequence.next === "forecast-history"
    ? { view: "history", date, ...place }
    : sequence.next === "past-years" ? { view: "years", date, ...place }
    : { view: sequence.next === "measurements" ? "day" : "chart", date, metric: "all", source: "observed", ...place };
  try {
    const result = await open(next, signal);
    signal.throwIfAborted();
    return { ...result, answer: { ...result.answer, message: outcome + " " +
      (result.model?.missing || "Opened " + label.toLowerCase() + " for that day.") } };
  } catch (error) {
    signal.throwIfAborted();
    if (error?.name === "AbortError") throw error;
    return { ...first, answer: { ...first.answer, message: outcome + " I couldn’t open " + label.toLowerCase() + " for that day." } };
  }
}

/** Describe the validated request the app is about to execute, not a model's reasoning. */
export function describeAskAction(card, today, forecastModel, viaModel) {
  const sequence = card.view === "search" && splitAskSequence(card.path);
  if (sequence) {
    const first = describeAskAction({ ...card, path: sequence.path }, today, forecastModel, viaModel);
    return first && { ...first, action: "2 steps", summary: first.summary + " → " + sequenceLabels[sequence.next] };
  }
  const address = formatAskCardPath(card, forecastModel);
  const path = address ? (askLocationPrefix(card.location) ?? "") + "/" + address : "";
  const visiblePlace = card.location ? card.location + " · " : "";
  const origin = viaModel ? "AI translated" : "No AI used";
  if (card.view !== "search") return { origin, action: "App view", summary: visiblePlace + askViewLabel(card), path };
  if (address === "last-snow") return {
    origin, action: "App search", summary: visiblePlace + "Latest snowfall · Station records and labeled estimates", path,
  };
  const search = parseWeatherSearch(address ? "/" + address : "", today);
  if (!search || search.error || search.examples) return null;
  if (search.web) return { origin, action:"App search", path, summary:"Public web sources · " + search.query };
  if (search.statistics) return { origin, action:"App search", path, summary:visiblePlace + search.description };
  if (search.comparison) return { origin, action: "App search", path, summary: [
    visiblePlace + search.label, search.revision ? "Newer forecast − preceding daily forecast" :
      (search.estimate ? "Historical estimate" : "Measurement") + " − " + search.lead + "-day forecast",
    search.rolling ? "Newest first" : askDayLabel(search.from) + " to " + askDayLabel(search.until),
  ].join(" · ") };
  const source = search.scope === "past" && !search.estimate && search.dailyArchive
    ? !search.measurementsOnly && search.filters.length === 1 && search.filters[0].name === "snow" && ["gt", "gte"].includes(search.filters[0].op)
      ? "Station measurements & storm reports" : "Station measurements"
    : search.title;
  const criteria = [filterSummary(search.groups), ...search.steps.map(searchStepSummary)].join(" → ");
  const when = search.rolling ? "Newest first" : search.from === search.until
    ? askDayLabel(search.from) : askDayLabel(search.from) + " to " + askDayLabel(search.until);
  return { origin, action: "App search", summary: visiblePlace + [criteria, source, when].join(" · "), path };
}

export function askViewMessage({ card, model, answer }) {
  if (answer?.message) return answer.message;
  if (model?.missing) return model.missing;
  if (card.view === "forecast") return "Back to the grid.";
  if (card.view === "history") return "The grid shows what was predicted and what was recorded.";
  if (card.view === "years") return card.years && card.years!=="none" ?
    "Comparing "+card.years.split(",").join(", ")+".": "Compare the same dates across years.";
  if (card.view === "search") return "Here are the matching days.";
  if (card.view === "chart") return model?.hourly?.length ? "See how it changes hour by hour." : "No hourly readings available.";
  const facts = [
    Number.isFinite(model?.day?.high) && "High " + temp(model.day.high),
    Number.isFinite(model?.day?.low) && "low " + temp(model.day.low),
  ].filter(Boolean);
  return facts.length ? facts.join(" · ") : "Shown in the main card.";
}

function waveFacts(context,day) {
    const rows=Array.isArray(context?.dates?.[day]) ? context.dates[day].slice(0,24) : [];
    const waves=Array.from({length:24},(_,hour)=>{
      const value=rows[hour]?.[2];
      return Number.isFinite(value) && value>=0 && value<=50 ? value : null;
    });
    const known=waves.filter(x=>x!==null);
    const source=context?.source ?? "Open-Meteo Marine · offshore model";
    const fmt=new Intl.NumberFormat(undefined,{maximumFractionDigits:1});
    const rangeOf=scale=>{
      const lo=fmt.format(Math.min(...known)*scale), hi=fmt.format(Math.max(...known)*scale);
      return lo===hi ? lo : lo+"–"+hi;
    };
    const feet=known.length ? rangeOf(3.280839895)+" ft" : null;
    const metres=known.length ? rangeOf(1)+" m" : null;
    const highest=known.length ? waves.indexOf(Math.max(...known)) : null;
    const hourLabel=hour=>new Intl.DateTimeFormat(undefined,{hour:"numeric",timeZone:"UTC"}).format(new Date(Date.UTC(2020,0,1,hour)));
    const message=feet ? "Offshore waves "+feet+" ("+metres+"), peaking around "+hourLabel(highest)+" local time on "+askDayLabel(day)+". Not a beach-break forecast."
      : context ? "No nearby offshore wave data for "+askDayLabel(day)+". Try a coastal location or an earlier forecast date."
        : "The offshore wave forecast couldn’t be loaded. Try again.";
    return {day,waves,feet,metres,source,hourLabel,message};
}

// Read only the explicit combined seas field. Swell, gusts and surf are different metrics.
export function coastalSeas(zone) {
  if (zone?.stale) return null;
  const periods=zone?.periods ?? [];
  const daytime=periods.filter(p=>!/(?:NIGHT|EVENING)\b/.test(p.period));
  const match=(daytime.length ? daytime : periods).map(p=>
    /\bseas\s+(?:around\s+)?(\d+(?:\.\d+)?)(?:\s*(?:to|[-–])\s*(\d+(?:\.\d+)?))?\s*ft\b/i.exec(p.forecast ?? "")
  ).find(Boolean);
  if (!match) return null;
  const lo=Number(match[1]), hi=Number(match[2] ?? match[1]);
  return hi>=lo && hi<=150 ? [lo,hi] : null;
}
const feetLabel=([lo,hi])=>String(lo)+(hi===lo ? "" : "–"+hi)+" ft";
const regionExtent=values=>values.length ? feetLabel([Math.min(...values.map(x=>x[0])),Math.max(...values.map(x=>x[1]))]) : null;
const alertPriority=event=>/warning/i.test(event) ? 0 : /watch/i.test(event) ? 1 : 2;
function coastalAlertGroups(official) {
  return [...new Map((Array.isArray(official?.alerts) ? official.alerts : [])
    .filter(alert=>typeof alert?.event==="string")
    .map(alert=>[alert.kind+":"+alert.event,alert])).values()]
    .sort((a,b)=>alertPriority(a.event)-alertPriority(b.event));
}

export async function readAskView(card, { fetchData, params, today, forecast, readSky }, signal) {
  if (["history", "years", "forecast", "search"].includes(card.view)) return { card };
  const day = card.date;
  if (card.view==="sky") {
    const [label,field]=skyFields[card.event];
    const sky=await readSky(day);
    signal.throwIfAborted();
    const stamp=field && sky?.[field];
    const timezone=params({}).get("timezone") || "UTC";
    const completeFormat=new Intl.DateTimeFormat(undefined,{timeZone:timezone,hour:"numeric",minute:"2-digit",timeZoneName:"short"});
    const shortFormat=new Intl.DateTimeFormat(undefined,{timeZone:timezone,hour:"numeric",minute:"2-digit"});
    const instant = value => typeof value==="string" && Number.isFinite(Date.parse(value)) ?
      new Date(Math.round(Date.parse(value)/60_000)*60_000) : null;
    const eventTime=instant(stamp);
    const time=eventTime ? completeFormat.format(eventTime) : null;
    const localTime=eventTime ? shortFormat.format(eventTime) : null;
    const zone=eventTime ? completeFormat.formatToParts(eventTime).find(part=>part.type==="timeZoneName")?.value : null;
    const moon=sky?.moon ?? null;
    const illumination=Number.isFinite(moon?.illuminationFraction)
      ? new Intl.NumberFormat(undefined,{style:"percent"}).format(moon.illuminationFraction) : "";
    const phase=moon?.phase ? phaseTitle(moon) : "";
    const message=!field
      ? phase ? phase+(illumination ? " · "+illumination+" illuminated" : "")+" on "+askDayLabel(day)+" (at local noon)." : "Couldn’t calculate the moon phase for that date."
      : time ? label+" is at "+time+" on "+askDayLabel(day)+"." :
        sky ? "No "+label.toLowerCase()+" occurs on "+askDayLabel(day)+" at this location." : "Couldn’t calculate "+label.toLowerCase()+" for that date.";
    const times=Object.fromEntries(Object.entries(skyFields).flatMap(([event,[,key]])=>{
      const when=key && instant(sky?.[key]);
      return when ? [[event,shortFormat.format(when)]] : [];
    }));
    return {card,answer:{message},model:{skyFact:{label,time,localTime,zone,date:day,stamp,message,phase,illumination,moon,times},day:{date:day}}};

  }
  if(card.view==="marine"){
    const region=marineRegion(card.location);
    if(region){
      const officialWork=region.id==="oregon-coast"
        ? fetchData("homeOfficialCoastal?"+new URLSearchParams({region:region.id,date:day}),signal).catch(()=>null) : undefined;
      const points=await Promise.all(region.points.map(async ([name,latitude,longitude])=>{
        const query=new URLSearchParams({kind:"marine",latitude,longitude,timezone:region.timezone});
        const context=await fetchData("homeForecastContext?"+query,signal).catch(()=>null);
        return {name,...waveFacts(context,day)};
      }));
      const official=await officialWork;
      signal.throwIfAborted();
      const available=points.filter(point=>point.feet);
      const zones=Array.isArray(official?.zones) ? official.zones : [];
      const readings=zones.map(coastalSeas).filter(Boolean);
      const officialRange=regionExtent(readings);
      const modelRange=regionExtent(available.map(point=>{
        const feet=point.waves.filter(Number.isFinite).map(v=>Math.round(v*32.80839895)/10);
        return [Math.min(...feet),Math.max(...feet)];
      }));
      const groups=coastalAlertGroups(official);
      const warnings=groups.filter(a=>alertPriority(a.event)===0);
      const primary=warnings.find(a=>a.kind==="beach") ?? warnings[0] ?? groups[0];
      const hazard=primary ? primary.event+(groups.length>1 ? " · +"+(groups.length-1)+" more" : "") : "";
      const source=officialRange ? "NWS nearshore seas" : "Modeled offshore waves";
      const partial=officialRange && readings.length<zones.length ? " · "+readings.length+"/"+zones.length+" zones" : "";
      const value=officialRange ?? modelRange;
      const preview=value ? {value,date:day,place:region.name,kind:source,note:hazard,effect:"wave",source:partial ? partial.slice(3) : ""} : null;
      const message=(value ? value+" · "+source+partial+" · "+region.name : "No wave forecasts available for "+region.name)+
        " · "+askDayLabel(day)+(hazard ? ". "+hazard : "")+".";
      return {card,answer:{message,preview},model:{marineRegion:{name:region.name,day,points,official,value,source,partial},day:{date:day}}};
    }
    const context=await fetchData("homeForecastContext?"+params({kind:"marine"}),signal).catch(()=>null);
    signal.throwIfAborted();
    const fact=waveFacts(context,day);
    return {card,answer:{message:fact.message,preview:fact.feet && {value:fact.feet,date:day,place:card.location,
      kind:"Modeled offshore waves",note:"Not a beach-break forecast",effect:"wave"}},model:{marineFact:fact,day:{date:day}}};
  }

  const observed = card.source === "observed" || (card.source === "auto" && day < today);
  const read = (method, values) => fetchData(method + "?" + params(values), signal);
  let reading, source, stale;
  const lead = card.lead;
  if (card.view === "archive") {
    const issued = await read("homeForecastHistory", { end: day, includeActuals: "0" });
    reading = issued.forecasts?.find((row) => row.lead === lead)?.days?.find((item) => item.date === day);
    source = reading?.source ?? issued.source;
  } else if (observed) {
    const result = await read("homePastWeather", {
      end: day,
      count: 1,
      observationSource: "station",
      searchDetails: "1",
      todayObserved: "1",
    });
    reading = result.days?.find((item) => item.date === day && item.kind === "station");
    source = reading?.source;
  } else if (day < today) {
    // A past prediction with no stated lead: show the history, not reconstructed weather.
    return { card: { ...card, view: "history" } };
  } else {
    const result = forecast ?? (await read("homeForecast", {}));
    reading = result.days?.find((item) => item.date === day);
    source = reading?.source ?? result.source;
    stale = result.stale;
  }
  const valid = hasWeatherReading(reading);
  const model = {
    ...dailyCellPreview(reading, day, lead, today, source),
    label: lead
      ? "Forecast made " + lead + (lead === 1 ? " day before" : " days before")
      : observed
        ? day === today
          ? "Station readings so far"
          : "Station measurements"
        : stale
          ? "Saved forecast"
          : "Latest forecast",
    source,
    missing: valid
      ? ""
      : lead
        ? "No archived forecast for this lead."
        : observed
          ? "No station measurements for this date. No estimates were substituted."
          : "No forecast for this date.",
    showHourly: true,
    chartOnly: card.view === "chart",
    metric: card.metric === "all" ? undefined : card.metric,
    hourly: reading?.hourly,
    astronomy: valid && reading?.hourly?.length ? await readSky?.(day).catch(() => null) : undefined,
  };
  return { card, model };
}

export function paintAskDay(element, result, onSkySelect) {
  element.dataset.askView = result.card.view;
  const sky=result.model?.skyFact;
  if(sky) {
    const event=result.card.event;
    const scene=skyScenes[event];
    const panel=document.createElement("section");
    panel.className="weather-ask-sky";
    panel.dataset.skyScene=scene;
    const picture=document.createElement("img");
    picture.className="weather-ask-sky-picture";
    picture.src=new URL("./sky-illustration-"+scene+".webp",import.meta.url);
    picture.alt="";
    picture.decoding="async";
    const hero=document.createElement("div");
    hero.className="weather-ask-sky-hero";
    const copy=document.createElement("div");
    copy.className="weather-ask-sky-copy";
    const heading=document.createElement("h2");
    heading.textContent=sky.label;
    const fact=document.createElement(sky.time ? "time":"p");
    fact.className="weather-ask-sky-fact";
    fact.textContent=sky.localTime ?? (event==="night-sky" && sky.phase ? sky.phase : sky.message);
    if(sky.time) {
      fact.dateTime=sky.stamp;
      if(sky.zone) {
        const zone=document.createElement("small");
        zone.className="weather-ask-sky-zone";
        zone.textContent=" "+sky.zone;
        fact.append(zone);
      }
    }
    else if(!(event==="night-sky" && sky.phase)) fact.classList.add("weather-ask-sky-unavailable");
    if(event==="night-sky" && sky.phase) {
      const phase=document.createElement("span");
      phase.className="weather-ask-sky-phase";
      phase.append(moonGraphic(sky.moon),fact);
      copy.append(heading,phase);
    } else copy.append(heading,fact);
    const date=document.createElement("p");
    date.className="weather-ask-sky-date";
    date.textContent=event==="night-sky" && sky.illumination
      ? askDayLabel(sky.date)+" · "+sky.illumination+" illuminated at local noon"
      : askDayLabel(sky.date)+(sky.time ? " · Level horizon" : "");
    copy.append(date);
    const credit=document.createElement("small");
    credit.className="weather-ask-sky-credit";
    credit.textContent="Illustration";
    hero.append(picture,copy,credit);
    panel.append(hero);
    if(onSkySelect) {
      const events=document.createElement("nav");
      events.className="weather-ask-sky-events";
      events.setAttribute("aria-label","Explore light and sky on this date");
      for(const key of skyLinks) {
        const choice=document.createElement("button");
        choice.type="button";
        choice.setAttribute("aria-pressed",String(key===event));
        choice.textContent=skyFields[key][0];
        const detail=sky.times[key] ?? (key==="night-sky" ? sky.phase : "");
        if(detail) {
          const detailText=document.createElement("span");
          detailText.textContent=detail;
          choice.append(detailText);
        }
        choice.onclick=()=>{ if(key!==event) onSkySelect(key); };
        events.append(choice);
      }
      panel.append(events);
    }
    element.replaceChildren(panel);

    return;
  }
  function officialCoast(official) {
    const wrap=document.createElement("div"); wrap.className="weather-ask-coast-official";
    const title=document.createElement("h3"); title.textContent="National Weather Service · Nearshore waters";
    wrap.append(title);
    if(!official){
      const missing=document.createElement("small"); missing.textContent="Official forecast and alerts unavailable."; wrap.append(missing); return wrap;
    }
    const alerts=Array.isArray(official.alerts) ? official.alerts : null;
    const section=document.createElement("div"); section.className="weather-ask-coast-alerts";
    for(const alert of alerts ?? []){
      const item=document.createElement("p");
      const lead=document.createElement("b"); lead.textContent=(alert.kind==="beach"?"Beach · ":"Marine · ")+alert.event;
      const summary=document.createElement("small"); summary.textContent=[alert.area,alert.hazard || alert.headline].filter(Boolean).join(" · ");
      item.append(lead,summary);section.append(item);
    }
    if(!alerts?.length){
      const info=document.createElement("small");
      info.textContent=alerts ? "No matching NWS beach or marine alerts in the feed for this date." : "NWS alert feed unavailable; check alerts locally.";
      section.append(info);
    }
    wrap.append(section);
    for(const zone of official.zones ?? []){
      const row=document.createElement("details");
      const name=document.createElement("summary");
      const forecast=zone.periods?.[0]?.forecast;
      const seas=forecast?.match(/\bSeas\b[^.]*\./i)?.[0];
      name.textContent=zone.name+" · "+(seas ?? (forecast ? zone.periods[0].period : "Forecast unavailable for this date"))+(zone.stale ? " · Saved bulletin" : "");
      row.append(name);
      for(const period of zone.periods ?? []){
        const line=document.createElement("p"); line.textContent=period.period+" · "+period.forecast; row.append(line);
      }
      if(typeof zone.url==="string" && /^https:\/\/tgftp\.nws\.noaa\.gov\/data\/forecasts\/marine\/coastal\/pz\/pzz\d{3}\.txt$/.test(zone.url)){
        const source=document.createElement("a"); source.href=zone.url; source.target="_blank"; source.rel="noopener"; source.textContent="NWS bulletin · "+zone.id; row.append(source);
      }
      wrap.append(row);
    }
    return wrap;
  }
  const coast=result.model?.marineRegion;
  if(coast){
    const panel=document.createElement("section");
    panel.className="weather-ask-marine weather-ask-coast";
    panel.dataset.forecast="marine";
    const hero=document.createElement("header"); hero.className="weather-ask-coast-hero";
    const heading=document.createElement("h2"); heading.textContent=coast.source;
    const amount=document.createElement("strong"); amount.textContent=coast.value ?? "No wave forecast";
    const stamp=document.createElement("p"); stamp.textContent=coast.name+" · "+askDayLabel(coast.day)+coast.partial;
    hero.append(heading,amount,stamp);
    appendMatchWeather(hero,"wave");
    panel.append(hero);
    if(coast.official!==undefined) {
      const drill=document.createElement("dialog"); drill.className="weather-ask-coast-dialog"; drill.setAttribute("aria-label","Official coastal forecasts and alerts");
      const head=document.createElement("div");
      const title=document.createElement("h2"); title.textContent="Coastal forecast details";
      const close=document.createElement("button"); close.type="button"; close.textContent="Close"; close.onclick=()=>drill.close();
      head.append(title,close); drill.append(head,officialCoast(coast.official));
      drill.addEventListener("click",event=>{if(event.target===drill && !event.composedPath().some(n=>n===head)) {
        const bounds=drill.getBoundingClientRect();
        if(event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom) drill.close();
      }});
      const actions=document.createElement("div"); actions.className="weather-ask-coast-actions";
      const groups=coastalAlertGroups(coast.official);
      const distinct=groups.slice(0,2);
      for(const alert of distinct) {
        const chip=document.createElement("span"); chip.className="weather-ask-coast-hazard"; chip.textContent=alert.event;
        actions.append(chip);
      }
      const button=document.createElement("button"); button.type="button";
      button.textContent=groups.length>distinct.length ? "Details · +"+(groups.length-distinct.length)+" more" : "NWS forecast & alerts";
      button.onclick=()=>drill.showModal(); actions.append(button);
      if(!groups.length && !Array.isArray(coast.official?.alerts)) {
        const unavailable=document.createElement("small"); unavailable.textContent="NWS alert feed unavailable"; actions.append(unavailable);
      }
      panel.append(actions,drill);
    }
    const stations=document.createElement("div"); stations.className="weather-ask-coast-stations";
    for(const point of coast.points){
      const station=document.createElement("article");
      const label=document.createElement("h3"); label.textContent=point.name.replace(" · offshore from "," · ");
      const range=document.createElement("strong"); range.textContent=point.feet ?? "Unavailable";
      station.append(label,range);
      if(point.feet) {
        const chart=document.createElement("div"); chart.className="weather-ask-marine-chart";
        chart.setAttribute("aria-hidden","true");
        const max=Math.max(.01,...point.waves.filter(Number.isFinite));
        for(const height of point.waves) {
          const bar=document.createElement("span");
          bar.style.setProperty("--wave-height",height===null ? "0%" : Math.max(4,height/max*100)+"%");
          chart.append(bar);
        }
        station.append(chart);
      }
      stations.append(station);
    }
    const note=document.createElement("small");
    const sources=[...new Set(coast.points.filter(point=>point.feet).map(point=>point.source))];
    note.textContent=["Offshore models, not breaking surf",...sources].join(" · ");
    panel.append(stations,note); element.replaceChildren(panel);
    return;
  }
  const marine=result.model?.marineFact;
  if(marine){
    const panel=document.createElement("section");
    panel.className="weather-ask-marine";
    const summary=document.createElement("div");
    const label=document.createElement("h2"); label.textContent="Offshore waves";
    const amount=document.createElement("strong"); amount.textContent=marine.feet ?? "No wave forecast";
    const day=document.createElement("p"); day.textContent=[marine.metres,askDayLabel(marine.day)].filter(Boolean).join(" · ");
    const note=document.createElement("small"); note.textContent=marine.feet ? marine.source+" · Not a beach-break forecast" : marine.message;
    summary.append(label,amount,day,note);
    panel.append(summary);
    if(marine.feet){
      const view=document.createElement("div");
      view.className="weather-ask-marine-chart";
      view.setAttribute("role","img"); view.setAttribute("aria-label","Hourly offshore wave heights in feet");
      const max=Math.max(.01,...marine.waves.filter(x=>x!==null));
      for(const [hour,height] of marine.waves.entries()){
        const bar=document.createElement("span");
        bar.style.setProperty("--wave-height",height===null ? "0%" : Math.max(4,height/max*100)+"%");
        bar.title=marine.hourLabel(hour)+": "+(height===null ? "No data" : (height*3.280839895).toFixed(1)+" ft");
        if(height===null) bar.dataset.missing="";
        view.append(bar);
      }
      panel.append(view);
    }
    element.replaceChildren(panel);
    return;
  }
  const contents = renderWeatherPreview(result.model);
  const title = contents[0]?.querySelector(".weather-preview-date");
  if (title) {
    title.setAttribute("role", "heading");
    title.setAttribute("aria-level", "2");
  }
  element.replaceChildren(...contents);
}

export function outsideAskForecast(date, today) {
  return date > resolveWeatherDate("+10d", today);
}
