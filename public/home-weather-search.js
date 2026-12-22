import { snowYearLabel } from "./weather-statistics.js";
import { makeAskChart } from "./home-ask-chart.js";
import { paintResearchReply } from "./home-ask-workflow.js";
import { appendMatchWeather } from "./home-ask-views.js";
import { parseAskWeb, webCitationLink } from "./home-ask-web.js";
import { cleanAskLanguage } from "./home-ask-language.js";
import { aggregateValue, parseWeatherStatistics, renderWeatherStatistics, runWeatherAggregate, runWeatherStatistics } from "./weather-statistics.js";
import { parseWeatherLocationPath } from "./weather-path.js";
import { readLastSnow, lastSnowReadings } from "./home-last-snow.js";
import { dateText } from "./same-date-weather.js";
import { annualSearchBlocks, compareForecastDays, filterSummary, forecastComparisonBlocks, parseForecastDifference, filterWeatherDays, linkedCheckOrder, matchSearchStep, parseWeatherSearch, precipitationFilters, searchBlocks, searchStepDate, searchStepSummary, usesDailyPrecipitation } from "./weather-search.js";

const patterns = [
  ["Snow over 2 inches", "snow/gt/2/in/latest"],
  ["Cool, dry forecast", "high/lt/75/f/and/rain/eq/0/in/latest"],
  ["Measured wind over 25 mph", "wind/gt/25/mph/past/last-month"],
  ["Last month’s estimated snowfall", "snow/gt/2/in/past/estimates/last-month"],
  ["What was predicted two days ahead", "high/lt/32/f/archive/2-days-out/last-14-days"],
];
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
const labelDate = date => dateText(date, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
function link(path, address) {
  const root = new URL("./", import.meta.url);
  const pinned = parseWeatherLocationPath("/" + location.pathname.slice(root.pathname.length));
  const target = new URL(address ? address(path === "./" ? "/" : path) :
    root.pathname + pinned.prefix.slice(1) + (path === "./" ? "" : "/" + path.replace(/^\//, "")), root);
  // Preserve explicit location parameters a person supplied; do not add GPS or saved-place data.
  for (const key of ["latitude", "longitude", "timezone", "name", "elevation"]) {
    const value = new URL(location.href).searchParams.get(key);
    if (value !== null) target.searchParams.set(key, value);
  }
  return target.href;
}
/** Render the same checked weather tiles and charts in the weather card or in chat. */
export function paintWeatherResearch(body, presentation, onOpen) {
  const cards = el("div",undefined,"weather-research-grid");
  for (const tile of (Array.isArray(presentation.tiles) ? presentation.tiles : []).slice(0,6)) {
    const card = el("article",undefined,"weather-research-tile");
    const effect = ["snow","rain","wind","clear"].includes(tile.effect) ? tile.effect : "";
    if (effect) card.dataset.weather=effect;
    const value=el("strong",cleanAskLanguage(tile.value),"weather-research-value");
    if(tile.unit) value.append(el("span",cleanAskLanguage(tile.unit),"weather-research-unit"));
    card.append(el("h2",cleanAskLanguage(tile.label),"weather-research-label"),value);
    const valid = date=>typeof date==="string" && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date));
    if(valid(tile.date)) card.append(el("time",labelDate(tile.date),"weather-research-date"));
    else if(valid(tile.from) && valid(tile.until)) card.append(el("small",labelDate(tile.from) + " to " + labelDate(tile.until),"weather-research-date"));
    card.append(el("small",[cleanAskLanguage(tile.source),cleanAskLanguage(tile.note)].filter(Boolean).join(" · "),"weather-research-note"));
    if (effect && effect!=="clear" && tile.value!=="—" && Number(tile.value.replaceAll(",",""))>0)
      appendMatchWeather(card,effect);
    if(onOpen && (valid(tile.date) || typeof tile.path==="string" && /^\/[a-z0-9./+-]{1,450}$/i.test(tile.path))) {
      const action=el("button",undefined,"weather-research-open");
      action.type="button";
      const contextual=valid(tile.date);
      action.setAttribute("aria-label",contextual ? "Show weather around " + labelDate(tile.date) : "Open " + cleanAskLanguage(tile.label));
      action.title=contextual ? "Show nearby days" : "Open result";
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      const path=document.createElementNS(svg.namespaceURI,"path");
      svg.setAttribute("viewBox","0 0 24 24");
      svg.setAttribute("aria-hidden","true");
      path.setAttribute("d","M13 5h6v6m0-6-8 8m7 0v6H5V6h6");
      svg.append(path);action.append(svg);
      action.onclick=()=>onOpen(tile);
      card.append(action);
    }
    cards.append(card);
  }
  body.replaceChildren();
  const charts=el("div",undefined,"weather-ask-chart-grid");
  for(const chart of (Array.isArray(presentation.charts) ? presentation.charts : []).slice(0,4)){
    const figure=makeAskChart(chart,(date,location)=>onOpen?.({date,location}));
    if(figure)charts.append(figure);
  }
  if(charts.childElementCount)body.append(charts);
  if(presentation.gridCard && onOpen){
    const grid=el("button","Open weather grid","weather-ask-chart-grid-link");grid.type="button";
    grid.onclick=()=>onOpen({card:presentation.gridCard});body.append(grid);
  }
  if(cards.childElementCount) body.append(cards);
  if(typeof presentation.detail==="string" && cleanAskLanguage(presentation.detail)) {
    const detail=el("div",undefined,"weather-research-detail");
    paintResearchReply(detail,presentation.detail);
    body.append(detail);
  }
}

export function mountHomeWeatherSearch({ panel, path: initialPath, fetchData, today, place, query, elevation, address, nameToSource, focusWeatherWeek }) {
  const status = panel.querySelector("[data-weather-search-status]");
  const title = panel.querySelector("h1");
  const body = panel.querySelector("[data-weather-search-body]");
  const examples = panel.querySelector("[data-weather-search-examples]");
  panel.querySelector("[data-weather-search-back]").href = link("./", address);
  let request;
  function showExamples() {
    const list = el("ul");
    for (const [label, path] of patterns) {
      const item = el("li"), anchor = el("a", label);
      anchor.href = link(path, address);
      item.append(anchor);
      list.append(item);
    }
    examples.replaceChildren(list);
    examples.hidden = false;
  }

  function matchedHero({date,value,source,kind,effect}) {
    panel.setAttribute("data-weather-match", "");
    status.textContent="";
    status.classList.remove("weather-search-answer");
    const hero=el("div",undefined,"weather-match-hero");
    const headline=el("div",undefined,"last-snow-lead");
    const when=el("time",labelDate(date),"last-snow-date");
    when.dateTime=date;
    headline.append(el("div",value,"last-snow-amount"),when,
      el("small",kind + (source ? " · " + source : ""),"last-snow-source"));
    const readings=el("div",undefined,"weather-match-readings");
    readings.dataset.date=date;
    readings.append(el("small","Checking readings…","last-snow-source"));
    hero.append(headline,readings);
    if(effect) {
      hero.dataset.matchWeather = effect;
      appendMatchWeather(hero,effect);
    }
    return hero;
  }

  function showSpell(query, spell, signal) {
    const card=el("section",undefined,"weather-spell");
    card.dataset.temperature=query.operation==="max"?"warm":"cold";
    const hero=el("div",undefined,"weather-spell-hero");
    const stat=el("strong",undefined,"last-snow-amount");
    const dates=el("span",undefined,"last-snow-date");
    const qualifiers=el("small",undefined,"last-snow-source");
    hero.append(stat,dates,qualifiers);
    const detail=el("div",undefined,"weather-spell-detail");
    const readings=el("div",undefined,"weather-spell-days");
    const controls=el("div",undefined,"weather-spell-comparison");
    const options=[spell,...(spell.alternative ? [spell.alternative] : [])];
    const buttons=options.length>1 ? options.map((option,i)=>{
      const span=option.span ?? (i===0 ? query.rollingDays : 7);
      const button=el("button",span+" days · "+option.value,"weather-annual-peak");
      button.type="button";
      button.setAttribute("aria-label","Show "+span+"-day stretch · "+option.value);
      button.onclick=()=>{if (!signal.aborted) show(option,true);};
      controls.append(button);
      return button;
    }) : [];
    function show(option, move) {
      stat.textContent=option.value;
      dates.textContent=option.dates;
      qualifiers.textContent=(option.span ?? query.rollingDays)+" days · "+spell.measure+" · "+spell.basis;
      buttons.forEach((button,i)=>button.setAttribute("aria-pressed",String(options[i]===option)));
      readings.replaceChildren();
      for (const day of (Array.isArray(option.readings) ? option.readings : []).slice(0,30)) {
        if(typeof day.date!=="string" || !Number.isFinite(Date.parse(day.date)) || !Number.isFinite(day.value)) continue;
        const button=el("button",undefined,"weather-spell-day");
        button.type="button";
        button.setAttribute("aria-pressed",String(day.date===option.date));
        button.append(el("time",dateText(day.date,{month:"short",day:"numeric"})),
          el("strong",aggregateValue(day.value,query)));
        button.onclick=()=>{
          if(signal.aborted || !focusWeatherWeek?.(day.date,option.start)) return;
          for(const other of readings.children) other.setAttribute("aria-pressed",String(button===other));
        };
        readings.append(button);
      }
      if (move) focusWeatherWeek?.(option.date,option.start);
    }
    show(spell,false);
    if (buttons.length) detail.append(controls);
    if (readings.childElementCount) detail.append(readings);
    if (spell.stationFallback) detail.append(el("small",spell.stationFallback+". Showing ERA5 estimates.","weather-annual-key"));
    if (spell.partial) detail.append(el("small",spell.coverage,"weather-annual-key"));
    card.append(hero,detail);
    body.append(card);
    panel.setAttribute("data-weather-match","");
  }

  function showAnnual(query, annual, signal) {
    const hero = el("section",undefined,"weather-annual");
    const summary = el("div",undefined,"weather-annual-summary");
    const year = el("strong",query.snowYear ? snowYearLabel(annual.year) : String(annual.year),"weather-annual-year");
    summary.append(year,el("span",annual.value,"weather-annual-total"),
      el("small",annual.partial ? "Highest available total · gaps in the record" : annual.basis));
    if (annual.ties>1) summary.append(el("small","Tied across "+annual.ties+" years · showing the latest"));
    const effect = query.field==="snow" ? "snow" : "rain";
    if(annual.months?.some(month=>month.value>0)) {
      summary.dataset.matchWeather=effect;
      appendMatchWeather(summary,effect);
    }
    const figure = el("figure",undefined,"weather-annual-chart");
    figure.dataset.metric=effect;
    const header = el("figcaption",undefined,"weather-annual-caption");
    const metric = ({ snow:"Snowfall",rain:"Rainfall",precip:"Precipitation" })[query.field];
    const value = el("span",metric+" by month","weather-annual-month-value");
    value.setAttribute("aria-live","polite");
    header.append(value);
    const chart = el("div",undefined,"weather-annual-bars");
    const months = (Array.isArray(annual.months) ? annual.months : []).slice(0,12);
    const max = Math.max(1,...months.map(month=>Number.isFinite(month.value) ? month.value : 0));
    const monthLabel = new Intl.DateTimeFormat(undefined,{month:"long",timeZone:"UTC"});
    const validDate = date => typeof date==="string" && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date));
    const shift = (date,n) => new Date(Date.parse(date) + n*86_400_000).toISOString().slice(0,10);
    const range = (start,end) => dateText(start,{month:"short",day:"numeric"}) + "–" + dateText(end,{month:"short",day:"numeric"});
    const week = annual.week;
    const reset = el("button",undefined,"weather-annual-peak");
    reset.type="button";
    const peak = week && validDate(week.start) && validDate(week.end) && validDate(week.date) && Number.isFinite(week.value);
    const activeLabel=el("span",undefined,"weather-annual-grid-label");
    activeLabel.setAttribute("aria-live","polite");
    const selections = [];
    function select(date,start,label,month) {
      if (signal.aborted || !hero.isConnected) return;
      if (!focusWeatherWeek?.(date,start)) {
        activeLabel.textContent="Daily grid unavailable";
        return;
      }
      activeLabel.textContent=label;
      for (const [id,button] of selections) button.setAttribute("aria-pressed",String(id===month));
      if (peak) reset.setAttribute("aria-pressed",String(month===null));
    }
    const peakLabel = peak ? "Heaviest "+(query.estimate ? "estimated" : "recorded")+" week · "+range(week.start,week.end) : "";
    if (peak) {
      reset.textContent=range(week.start,week.end)+" · "+aggregateValue(week.value,query);
      reset.setAttribute("aria-label",peakLabel+", "+aggregateValue(week.value,query));
      reset.setAttribute("aria-pressed","true");
      reset.onclick=()=>{
        value.textContent=metric+" by month";
        select(week.date,week.start,peakLabel,null);
      };
      header.append(reset);
    }
    for (const month of months) {
      if(!Number.isInteger(month.month) || month.month<1 || month.month>12) continue;
      const name=monthLabel.format(new Date(Date.UTC(annual.year,month.month-1,12)));
      const known=Number.isFinite(month.value);
      const partial=known && month.comparable<month.days;
      const label=name+": "+(known ? aggregateValue(month.value,query)+(partial ? " (partial coverage)" : "") : "no readings");
      const button=el("button",undefined,"weather-annual-bar");
      button.type="button";
      button.title=label;
      button.setAttribute("aria-label",label);
      button.setAttribute("aria-pressed","false");
      button.dataset.coverage=known ? partial ? "partial" : "complete" : "missing";
      button.disabled=!known || !validDate(month.date);
      const plot=el("span",undefined,"weather-annual-plot");
      const fill=el("span",undefined,"weather-annual-fill");
      fill.style.setProperty("--bar-size",(known ? Math.min(100,Math.max(0,month.value/max*100)) : 0)+"%");
      plot.append(fill);
      button.append(plot,el("span",name.slice(0,3),"weather-annual-abbr"));
      button.onclick=()=>{
        value.textContent=label;
        // Show an actual peak day within that month with adjacent days.
        const start=shift(month.date,-3);
        select(month.date,start,range(start,shift(start,6))+" · Around "+dateText(month.date,{month:"short",day:"numeric"}),month.month);
      };
      selections.push([month.month,button]);
      chart.append(button);
    }
    figure.append(header,chart,activeLabel);
    if (annual.partial) figure.append(el("small","Hatched bars have missing days; a dash means no data.","weather-annual-key"));
    const available = months.filter(month=>validDate(month.date) && Number.isFinite(month.value));
    const fallback = available.sort((a,b)=>b.value-a.value || a.month-b.month)[0];
    if (peak) activeLabel.textContent=peakLabel;
    else if (fallback) activeLabel.textContent="No complete seven-day stretch to rank · showing "+dateText(fallback.date,{month:"short",day:"numeric"});
    hero.append(summary,figure);
    body.append(hero);
    panel.setAttribute("data-weather-match","");
    return peak ? {date:week.date,anchor:week.start} : fallback ? {date:fallback.date,anchor:shift(fallback.date,-3)} : {};
  }

  function showReadingContext(day) {
    const target = body.querySelector(".weather-match-readings");
    if (!target || target.dataset.date !== day.date || day.kind === "loading") return;
    const facts = lastSnowReadings({ ...day, windKmh: day.windKmh ?? day.recap?.windKmh });
    target.replaceChildren();
    // Keep missing observations distinct from estimates and from weather
    // forecasts issued before the day.
    if (!facts.length) {
      target.append(el("small", "No other readings for this date", "last-snow-source"));
      return;
    }
    target.append(el("small", day.kind === "estimate" ? "Historical estimates" : "Station readings", "last-snow-source"));
    const readings = el("dl", undefined, "last-snow-readings");
    readings.title = day.source ?? "";
    for (const [name, value] of facts) {
      const metric = el("div");
      metric.append(el("dt", name), el("dd", value));
      readings.append(metric);
    }
    target.append(readings);
  }

  async function runDifference(spec, here, signal) {
    title.textContent = spec.title;
    status.textContent = "Checking forecast snapshots…";
    const read = (endpoint, values) => fetchData(endpoint + "?" + new URLSearchParams({
      latitude: here.latitude, longitude: here.longitude, timezone: here.timezone, name: here.name, ...values,
    }), signal);
    const forecastSource = spec.explicitModel ? nameToSource(spec.model) : query().forecastSource;
    const shift = (date, offset) => new Date(Date.parse(date) + offset * 86_400_000).toISOString().slice(0, 10);
    const targetEnd = spec.revision ? [shift(spec.until, 10), shift(today(), 10)].sort()[0] : spec.until;
    let best = null, checked = 0, failures = 0;
    const blocks = forecastComparisonBlocks(spec.from, targetEnd, today());
    for (let i = 0; i < blocks.length && !signal.aborted; i++) {
      const part = blocks[i];
      const earliest = shift(part.end, 1 - part.count);
      status.textContent = "Checking forecasts through " + labelDate(part.end) + "…";
      const forecastRequest = read("homeForecastHistory", {
        end: part.end, comparisonCount: part.count, comparisonMetric: spec.metric, forecastSource,
        includeActuals: "0", ...elevation(here),
      });
      const actual = [];
      const mark = () => { if (!signal.aborted) failures++; };
      const matchMeasurements = async () => {
        if (spec.revision) return;
        const temp = !spec.estimate && ["high", "low"].includes(spec.metric);
        const precip = !spec.estimate && ["rain", "snow", "precip"].includes(spec.metric);
        const from = [earliest, spec.from].sort().at(-1), until = [part.end, spec.until].sort()[0];
        const chunks = temp || precip ? annualSearchBlocks(from, until) : searchBlocks(from, until, 8);
        for (let at = 0; at < chunks.length && !signal.aborted; at += 2) {
          await Promise.all(chunks.slice(at, at + 2).map(chunk => read("homePastWeather", {
            ...chunk, observationSource: spec.estimate ? "era5" : "station", searchDetails: "1",
            ...(temp ? { temperatureArchive: spec.metric } : precip ? { dailyArchive: spec.metric } : {}),
          }).then(data => {
            actual.push(...(data.days ?? []));
            if (data.sourceUnavailable) mark();
          }, mark)));
        }
      };
      const [forecast] = await Promise.allSettled([forecastRequest, matchMeasurements()]);
      if (signal.aborted) return;
      if (forecast.status === "rejected") { mark(); continue; }
      if (forecast.value.archiveUnavailable) mark();
      const value = compareForecastDays(spec, forecast.value.forecasts ?? [], actual, here.timezone, forecast.value.source);
      checked += value.compared;
      const next = value.results[0];
      if (next && (!best || next.date > best.date || next.date === best.date &&
        ((next.time ?? "") > (best.time ?? "") || (next.time ?? "") === (best.time ?? "") && Math.abs(next.delta) > Math.abs(best.delta)))) best = next;
      // The forecast can't be revised after its target day. Once older target
      // dates can no longer beat the best revision date, no more reads are needed.
      if (best && (!spec.revision || best.date >= earliest)) break;
    }
    if (signal.aborted) return;
    if (!best) {
      status.textContent = checked ? "No matching differences" : "No comparable forecast snapshots";
      const message = (checked ? "No match in " + checked + " comparable forecast pairs." :
        "I couldn’t find comparable forecast and " + (spec.revision ? "forecast-history records." : "weather records."))
        + (failures ? " Some archive records couldn’t be loaded." : "");
      body.append(el("p", message, "weather-search-note"));
      return { message };
    }
    panel.setAttribute("data-weather-match", "");
    status.textContent = "";
    const hero = el("div", undefined, "weather-match-hero");
    const lead = el("div", undefined, "last-snow-lead");
    const date = el("time", labelDate(best.target), "last-snow-date");
    date.dateTime = best.target;
    lead.append(el("div", best.difference, "last-snow-amount"), date,
      el("small", best.source ?? spec.title, "last-snow-source"));
    const readings = el("dl", undefined, "last-snow-readings");
    const before = best.beforeLead + (best.beforeLead === 1 ? " day out" : " days out");
    const after = spec.revision ? best.afterLead + (best.afterLead === 1 ? " day out" : " days out") :
      (spec.estimate ? "Historical estimate" : "Measured");
    for (const [label, value] of [[before, best.beforeValue], [after, best.afterValue]]) {
      const item = el("div");
      item.append(el("dt", label), el("dd", value));
      readings.append(item);
    }
    hero.append(lead, readings);
    body.append(hero);
    if (spec.revision) body.append(el("p", best.captured
      ? "Newer forecast saved " + labelDate(best.date) + "."
      : "Newer forecast around " + labelDate(best.date) + " · daily archive, not every individual forecast.", "weather-search-note"));
    if (failures) body.append(el("p", "Some archive records couldn’t be loaded.", "weather-search-note"));
    const headline = spec.revision ? (best.captured ? "Revision saved " : "Revision around ") + labelDate(best.date) + " for " + labelDate(best.target)
      : labelDate(best.target) + " · " + before;
    return { date: best.target, match: spec.revision ? { date: best.target, kind: "comparison" } : best.day,
      message: headline + ": " + best.beforeValue + " → " + best.afterValue + " (" + best.difference + ")."
        + (spec.estimate ? " Compared with a historical estimate." : "") +
        (failures ? " Some archive records couldn’t be checked." : "") };
  }

  async function run(path = initialPath, parentSignal, { reveal = true } = {}) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    if (parentSignal?.aborted) return;
    const signal = parentSignal ? AbortSignal.any([controller.signal, parentSignal]) : controller.signal;
    const here = place();
    if (reveal) panel.hidden = false;
    panel.removeAttribute("data-chart-only");
    body.replaceChildren();
    examples.hidden = true;
    status.classList.remove("weather-search-answer");
    const lastSnow = /^\/last-snow\/?$/i.test(path);
    panel.toggleAttribute("data-last-snow", lastSnow);
    panel.removeAttribute("data-weather-match");
    if (lastSnow) {
      const localToday = today();
      title.textContent = "Last snowfall";
      status.textContent = "Checking weather records…";
      const read = (endpoint, values) => fetchData(endpoint + "?" + new URLSearchParams({
        latitude: here.latitude, longitude: here.longitude, timezone: here.timezone, name: here.name, ...values,
      }), signal);
      const answer = await readLastSnow({ today: localToday, read, signal });
      if (!answer || signal.aborted) return;
      if (!answer.date) {
        status.textContent = answer.message;
        return answer;
      }
      status.textContent = "";
      const amount = el("div", answer.amount, "last-snow-amount");
      const when = el("time", labelDate(answer.date), "last-snow-date");
      when.dateTime = answer.date;
      const lead = el("div", undefined, "last-snow-lead");
      lead.append(amount, when, el("small", answer.kind + " · " + answer.source, "last-snow-source"));
      if (answer.note) lead.append(el("small", answer.note, "last-snow-source"));
      const readings = el("dl", undefined, "last-snow-readings");
      for (const [name, value] of lastSnowReadings(answer.day)) {
        const metric = el("div");
        metric.append(el("dt", name), el("dd", value));
        readings.append(metric);
      }
      body.append(lead);
      if (readings.childElementCount) {
        const context = el("div");
        context.append(el("small", answer.day.kind === "estimate" ? "Weather estimates for that day" : "Station readings for that day", "last-snow-source"), readings);
        body.append(context);
      }
      return answer;
    }
    const web = parseAskWeb(path);
    if (web) {
      title.textContent = "Public web sources";
      status.textContent = "Looking up public sources…";
      const result = await fetchData("planHomeAsk", signal, { publicSearch:{ query:web.query } }).catch(() => null);
      if (signal.aborted) return;
      if (result?.status !== "ready") {
        status.textContent = "Public search couldn’t be loaded.";
        return { message:status.textContent };
      }
      const list = el("ol", undefined, "weather-web-sources");
      for (const hit of (result.results ?? []).slice(0,6)) {
        const href = webCitationLink(hit.url), name = cleanAskLanguage(hit.title);
        if (!href || !name) continue;
        const item = el("li"), link = el("a", name);
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        item.append(link, el("small", cleanAskLanguage(hit.source) +
          (hit.kind === "unverified-report" ? " · Unverified public report" : " · Reference")));
        if (hit.description) item.append(el("p", cleanAskLanguage(hit.description)));
        list.append(item);
      }
      status.textContent = list.childElementCount ? web.query : "No matching public sources.";
      if (list.childElementCount) body.append(list);
      const sources = (result.sources ?? []).filter(source => source.status === "ok").map(source => cleanAskLanguage(source.label)).filter(Boolean);
      if (sources.length) body.append(el("p", "Searched " + sources.join(", ") + ". Not a station or forecast archive.", "weather-search-note"));
      return { message:list.childElementCount ? "Found " + list.childElementCount + " public sources. They’re in the card." : status.textContent };
    }
    const stats = parseWeatherStatistics(path, today());
    if (stats && !stats.error) {
      title.textContent = stats.title;
      status.textContent = stats.aggregate ? "Checking daily readings…" : "Finding nearby lightning reports…";
      const read = (endpoint, values) => fetchData(endpoint + "?" + new URLSearchParams({
        latitude: here.latitude, longitude: here.longitude, timezone: here.timezone, name: here.name, ...values,
      }), signal);
      if (stats.aggregate) {
        const answer = await runWeatherAggregate({ query:stats, read, signal, body, status, el,
          estimateLink:link(path.replace(/\/past(?:\/prefer-observed)?(?=\/|$)/,"/past/estimates"), address) });
        if (answer?.winterRows && !signal.aborted) {
          const plots=el("section",undefined,"weather-winter-plots");
          for (const chart of answer.charts ?? []) {
            const view=makeAskChart(chart,date=>{
              if (signal.aborted) return;
              const lead=new Date(Date.parse(date)-259_200_000).toISOString().slice(0,10);
              focusWeatherWeek?.(date,lead);
            });
            if(view) plots.append(view);
          }
          body.append(plots);
          const coverage=el("details",undefined,"weather-winter-coverage");
          coverage.append(el("summary",stats.snowYear ? "Daily record coverage by snow year" : "Daily record coverage by winter"));
          const rows=el("ul");
          for(const winter of answer.winterRows) rows.append(el("li",
            winter.from.slice(0,4)+"–"+winter.until.slice(2,4)+": "+
            (winter.comparable ? winter.comparable+" of "+winter.days+" days" : "No readings")));
          coverage.append(rows);
          body.append(coverage);
        }
        if(answer?.monthRows && !signal.aborted) {
          const plots=el("section",undefined,"weather-month-plots");
          for(const chart of answer.charts ?? []) {
            const view=makeAskChart(chart);
            if(view)plots.append(view);
          }
          body.append(plots);
        }
        if (answer?.spell && !signal.aborted) showSpell(stats,answer.spell,signal);
        if (answer?.annual && !signal.aborted) return { ...answer, ...showAnnual(stats,answer.annual,signal) };
        if (answer?.date && answer.preview && !signal.aborted) body.prepend(matchedHero(answer.preview));
        return answer;
      }
      const result = await runWeatherStatistics({ query:stats, read, signal, forecastSource:query().forecastSource,
        elevation:elevation(here), progress: (i, n) => { status.textContent = "Checking forecast archive (" + i + "/" + n + ")…"; },
      }).catch(() => null);
      if (signal.aborted) return;
      if (!result) { status.textContent = "The lightning report archive couldn’t be loaded."; return { message:status.textContent }; }
      return renderWeatherStatistics({ query:stats, result, body, status, el });
    }
    const forecastModel = query().forecastSource;
    const comparison = parseForecastDifference(path, today(), ({ gfs_seamless: "gfs", jma_seamless: "jma" })[forecastModel] ??
      (forecastModel === "auto" ? undefined : forecastModel));
    if (comparison && !comparison.error) return runDifference(comparison, here, signal);
    const search = parseWeatherSearch(path, today());
    if (!search || search.examples || search.error) {
      title.textContent = "Weather search";
      status.textContent = search?.error ?? "Open a search by condition, amount, or temperature.";
      showExamples();
      return;
    }
    title.textContent = search.title;
    const forecastSource = search.model ? nameToSource(search.model) : query().forecastSource;
    const selection = el("div", undefined, "weather-search-filters");
    selection.append(el("span", filterSummary(search.groups)));
    for (const step of search.steps) selection.append(el("span", searchStepSummary(step)));
    body.append(selection);
    status.textContent = "Checking " + here.name + "…";
    const rows = [];
    let scanned = 0, rollingUsable = 0;
    let issue = false, failed = 0, calls = 0, stale = false, origin, sequenceMatches, linkedMissing = 0;
    const stepCache = new Map();
    const read = (endpoint, values = {}) => {
      const args = new URLSearchParams({
        latitude: here.latitude, longitude: here.longitude, timezone: here.timezone, name: here.name, ...values,
      });
      return fetchData(endpoint + "?" + args, signal);
    };
    async function take(fn) {
      calls++;
      try { await fn(); } catch { if (!signal.aborted) failed++; }
    }
    const temperatureArchive = filters => filters.length && ["high", "low"].includes(filters[0].name)
      && filters.every(filter => filter.name === filters[0].name) ? filters[0].name : null;
    async function pastRows(part, filters, estimate, allowStorm = false, groups = [filters]) {
      const precipitation = precipitationFilters(filters);
      const daily = usesDailyPrecipitation("past", filters);
      const args = {
        ...part, observationSource: estimate ? "era5" : "station", searchDetails: "1",
        ...(!estimate && temperatureArchive(filters) ? { temperatureArchive:temperatureArchive(filters) } : {}),
        ...(allowStorm && daily && !estimate && filters.length === 1 && filters[0].name === "snow" &&
          ["gt", "gte"].includes(filters[0].op) ? { stormReports: "1" } : {}),
        ...(daily ? { dailyArchive: [...new Set(filters.map(filter => filter.name))].join(","),
          ...(groups.length > 1 ? { dailyArchiveAny: "1" } : {}) } :
          filters.some(filter => filter.name === "condition" && filter.condition === "clear") ? { daytimeConditions: "1" } : {}),
      };
      const data = await read("homePastWeather", args);
      if (data.sourceUnavailable) issue = true;
      const regular = data.days ?? [];
      if (signal.aborted || daily || estimate || !precipitation.length) return regular;
      // A weather-only OR branch can already prove the condition. Don't fetch
      // daily gauges for dates where the regular readings settle the match.
      const from = new Date(Date.parse(part.end) - (part.count - 1) * 86_400_000).toISOString().slice(0, 10);
      const known = filterWeatherDays({ ...search, from, until: part.end, filters, groups }, regular);
      if (known.usable === part.count) return regular;
      try {
        const gauges = await read("homePastWeather", { ...part, observationSource: "station", searchDetails: "1",
          dailyArchive: [...new Set(precipitation.map(filter => filter.name))].join(","), dailyArchiveAny: "1",
        });
        if (gauges.sourceUnavailable) issue = true;
        const byDate = new Map(regular.filter(day => day.kind === "station").map(day => [day.date, day]));
        return regular.concat((gauges.days ?? []).map(gauge => {
          const day = byDate.get(gauge.date);
          const fields = Object.fromEntries(["precipitationMm", "rainMm", "snowfallCm"].flatMap(key =>
            Number.isFinite(gauge[key]) ? [[key, gauge[key]]] : []));
          return day ? { ...day, ...fields, distanceKm: gauge.distanceKm,
            source: [day.source, gauge.source].filter(Boolean).join(" + ") } : gauge;
        }));
      } catch {
        if (!signal.aborted) issue = true;
        return regular;
      }
    }
    async function linkedRead(step, date, estimate) {
      const key = search.steps.indexOf(step) + "/" + date + "/" + estimate;
      if (!stepCache.has(key)) {
        const job = (async () => {
          let days = [];
          await take(async () => {
            if (search.scope === "archive") {
              const data = await read("homeForecastHistory", { end: date, forecastSource, includeActuals: "0", ...elevation(here) });
              if (data.archiveUnavailable) issue = true;
              days = (data.forecasts?.find(row => row.lead === search.lead)?.days ?? [])
                .filter(day => day.date === date).map(day => ({ ...day, source: day.source ?? data.source }));
            } else days = await pastRows({ end: date, count: 1 }, step.filters, estimate, false, step.groups);
          });
          return days;
        })();
        stepCache.set(key, job);
        if (stepCache.size > 256) stepCache.delete(stepCache.keys().next().value);
      }
      return stepCache.get(key);
    }
    const checkOrder = linkedCheckOrder(search.scope, search.steps);
    async function checkCandidate(base, fromForecast) {
      const next = [];
      for (const step of checkOrder) {
        if (signal.aborted) return null;
        const date = searchStepDate(base.day.date, step);
        const prefersMeasured = step.mode === "prefer-observed";
        const estimate = step.mode ? step.mode === "estimated" : search.estimate;
        let readings = fromForecast ?? await linkedRead(step, date, estimate);
        if (signal.aborted) return null;
        let verdict = matchSearchStep(search, step, date, readings);
        if (!fromForecast && prefersMeasured && !verdict.usable) {
          readings = await linkedRead(step, date, true);
          if (signal.aborted) return null;
          verdict = matchSearchStep(search, step, date, readings);
        }
        if (!verdict.match) {
          if (!verdict.usable) linkedMissing++;
          return null;
        }
        next.push({ ...verdict.match, offset: step.offset });
      }
      return { ...base, next: next.sort((a, b) => a.offset - b.offset) };
    }
    async function checkSequences(candidates, fromForecast) {
      if (!search.steps.length) return candidates;
      const successes = [];
      for (let i = 0; i < candidates.length && !signal.aborted; i += 3) {
        if (!fromForecast) status.textContent = "Checking the linked days…";
        const batch = await Promise.all(candidates.slice(i, i + 3).map(candidate => checkCandidate(candidate, fromForecast)));
        successes.push(...batch.filter(Boolean));
        if (search.rolling && successes.length) return successes.slice(0, 1);
      }
      return successes;
    }
    if (search.scope === "latest") {
      await take(async () => {
        const data = await read("homeForecast", { forecastSource, ...elevation(here) });
        rows.push(...(data.days ?? []));
        origin = data.source;
        stale = data.stale;
      });
    } else {
      const annual = search.scope === "past" && !search.estimate && (search.dailyArchive || temperatureArchive(search.filters));
      let remaining = search.until;
      const [filter] = search.filters;
      if (search.rolling && search.scope === "past" && !search.estimate && !search.steps.length && search.filters.length === 1 &&
        ["snow","rain","precip","high","low"].includes(filter.name) && ["gt", "gte"].includes(filter.op)) {
        const indexed = await read("homePastWeather", {
          from: search.from, end: search.until,
          ...(filter.name === "snow" ? { snowFind:filter.op, snowAmount:filter.amount, snowUnit:filter.unit } :
            { dailyFind:filter.op, dailyMetric:filter.name, dailyAmount:filter.amount, dailyUnit:filter.unit }),
        }).then(result => result.indexedDaily ?? result.indexedSnow).catch(() => null);
        if (signal.aborted) return;
        if (indexed && /^\d{4}-\d{2}-\d{2}$/.test(indexed.coveredFrom) && indexed.coveredFrom >= search.from &&
          indexed.coveredFrom <= search.until && Array.isArray(indexed.days) && Number.isInteger(indexed.newerUsable)) {
          const matches = filterWeatherDays(search, indexed.days).matches;
          if (!indexed.days.length || matches.length) {
            scanned += 1 + Math.round((Date.parse(search.until) - Date.parse(indexed.coveredFrom)) / 86_400_000);
            rollingUsable += indexed.newerUsable;
            rows.push(...indexed.days);
            remaining = matches.length ? null : searchStepDate(indexed.coveredFrom, { offset: -1 });
          }
        }
      }
      const blocks = remaining === null ? [] : annual ? annualSearchBlocks(search.from, remaining) :
        searchBlocks(search.from, remaining, search.batch);
      const parallel = search.rolling && (search.dailyArchive || annual) ? 1 : 2;
      for (let i = 0; i < blocks.length && !signal.aborted; i += parallel) {
        const chunk = blocks.slice(i, i + parallel);
        scanned += chunk.reduce((total, part) => total + part.count, 0);
        await Promise.all(chunk.map(part => take(async () => {
          if (search.scope === "archive") {
            const data = await read("homeForecastHistory", { end: part.end, forecastSource, includeActuals: "0", ...elevation(here) });
            const days = data.forecasts?.find(row => row.lead === search.lead)?.days ?? [];
            const first = Date.parse(part.end) - (part.count - 1) * 86_400_000;
            for (const day of days) if (Date.parse(day.date) >= first && day.date <= part.end)
              rows.push({ ...day, source: day.source ?? data.source });
            if (data.archiveUnavailable) issue = true;
          } else {
            rows.push(...await pastRows(part, search.filters, search.estimate, !search.measurementsOnly, search.groups));
          }
        })));
        if (signal.aborted) return;
        if (search.rolling) {
          const batch = filterWeatherDays(search, rows);
          if (batch.matches.length) {
            sequenceMatches = await checkSequences(batch.matches);
            if (sequenceMatches.length) break;
          }
          // Older chunks cannot change a completed newer chunk. Keep only its
          // coverage count, not its rows, so a long search stays linear.
          rollingUsable += batch.usable;
          rows.length = 0;
        }
        if (search.rolling && i + parallel < blocks.length) {
          const year = blocks[i + parallel].end.slice(0, 4);
          status.textContent = "Checking older records (" + year + ")…";
        }
      }
    }
    if (signal.aborted) return;
    if (calls && failed === calls) {
      status.textContent = "Weather data couldn’t be loaded.";
      const retry = el("button", "Retry");
      retry.type = "button";
      retry.addEventListener("click", () => void run(path, parentSignal));
      selection.after(retry);
      return { message: "I couldn’t load the weather records for this search." };
    }
    const { matches: firstDayMatches, usable: lastChunkUsable } = filterWeatherDays(search, rows);
    const matches = search.steps.length
      ? (search.rolling ? sequenceMatches ?? [] : await checkSequences(firstDayMatches, search.scope === "latest" ? rows : undefined))
      : firstDayMatches;
    if (signal.aborted) return;
    const usable = rollingUsable + lastChunkUsable;
    status.classList.add("weather-search-answer");
    status.textContent = matches.length
      ? labelDate(matches[0].day.date) + " · " + matches[0].values.join(" · ")
      : usable ? "No matches in the available records" : "No comparable measurements";
    const first = matches[0];
    const showMatch = Boolean(first && search.scope === "past");
    const effect = (first?.day.snowfallCm ?? 0) > 0 ? "snow" : (first?.day.rainMm ?? 0) > 0 ? "rain" :
      Math.max(first?.day.windKmh ?? 0, first?.day.gustKmh ?? 0) > 16 ? "wind" : "";
    if (showMatch) {
      title.textContent = search.filters.length === 1
        ? search.filters[0].label.split(/ [><=≥≤≠]/)[0]
        : "Weather match";
      const kind = first.day.reportKind === "storm" ? "Measured within 24h" : search.estimate ? "Historical estimate" : "Measured";
      const hero = matchedHero({ date:first.day.date,value:first.values.join(" · "),source:first.day.source,kind,effect });
      if (first.next?.length) {
        const sequence = el("ol", undefined, "weather-match-sequence");
        for (const item of first.next) {
          const entry = el("li"), a = el("a");
          a.href = link(item.day.date, address);
          a.dataset.askDay = item.day.date;
          a.append(el("small", labelDate(item.day.date), "last-snow-source"), el("strong", item.values.join(" · ")),
            el("small", item.day.kind === "estimate" ? "Historical estimate" : item.day.source || "Station readings", "last-snow-source"));
          if (item.day.source) a.title = item.day.source;
          entry.append(a);
          sequence.append(entry);
        }
        hero.append(sequence);
      }
      selection.replaceWith(hero);
    }
    if (stale) body.append(el("p", "Using a saved forecast. A newer forecast couldn’t be loaded.", "weather-search-note"));
    if (linkedMissing) body.append(el("p", "Some linked days lacked comparable readings.", "weather-search-note"));
    if (failed || issue) body.append(el("p", "Some parts of the archive couldn’t be loaded.", "weather-search-note"));
    if (search.scope !== "latest" && usable < scanned && !(search.rolling && matches.length)) {
      const missing = scanned - usable;
      body.append(el("p", missing + (missing === 1 ? " day lacked comparable data." : " days lacked comparable data."), "weather-search-note"));
    }
    if (search.scope === "latest" && rows.length > usable) {
      const daysInWindow = rows.filter(({ date }) => date >= search.from && date <= search.until).length;
      const missing = daysInWindow - usable;
      if (missing > 0) body.append(el("p", missing + (missing === 1 ? " forecast day lacked comparable data." : " forecast days lacked comparable data."), "weather-search-note"));
    }
    const range = search.scope === "latest" ? "" : labelDate(search.from) + " to " + labelDate(search.until);
    if (!matches.length) {
      const message = usable ? (range ? "No match in the available records from " + range + "." : "No match in the upcoming forecast.") :
        search.scope === "past" && !search.estimate ? "No comparable station readings from " + range + "." :
          "No comparable weather data for these filters.";
      body.append(el("p", message, "weather-search-note"));
      if (search.scope === "past" && !search.estimate) {
        const option = el("a", "Search estimates instead");
        option.href = link(path.replace(/^\/|\/$/g, "").replace(/\/measurements(?=\/|$)/, "") + "/estimates", address);
        body.append(option);
      }
      return { message: failed || issue ? message + " Some parts of the archive couldn’t be loaded." : linkedMissing ? message + " Some linked days lacked comparable readings." : message };
    }
    const days = el("ol", undefined, "weather-search-matches");
    for (const { day, values, next } of (showMatch ? (search.rolling ? [] : matches.slice(1)) : matches)) {
      const item = el("li"), anchor = el("a");
      anchor.dataset.askDay = day.date;
      if (search.scope === "archive") anchor.dataset.askLead = String(search.lead);
      anchor.href = link(day.date + (search.scope === "archive" ? "/" + search.lead + (search.lead === 1 ? "-day-out" : "-days-out") : "") +
        (search.model ? "/model-" + search.model : ""), address);
      const date = el("time", labelDate(day.date));
      date.dateTime = day.date;
      const facts = el("strong", values.join(" · "));
      const source = el("small", day.source ?? origin ?? (search.scope === "archive" ? "Archived forecast" : search.title));
      anchor.append(date, facts, source);
      if (next?.length) anchor.append(el("small", next.map(item => labelDate(item.day.date) + " · " + item.values.join(" · ")
        + (item.day.kind === "estimate" ? " (estimate)" : "")).join("; ")));
      item.append(anchor);
      days.append(item);
    }
    if (days.childElementCount) body.append(days);
    const direction = search.scope === "latest" ? "First match" : search.count === 1 ? "Recorded for" : "Most recent available match";
    const measuredRain = search.dailyArchive && !search.estimate && search.filters.some(filter => filter.name === "rain");
    if (measuredRain) {
      const lead = body.querySelector(".last-snow-lead");
      if (lead) lead.querySelector(".last-snow-source").title = "Station gauge total for the reporting day; no snowfall recorded.";
    }
    const newer = search.rolling ? Math.round((Date.parse(search.until) - Date.parse(first.day.date)) / 86_400_000) : 0;
    const newerUsable = newer > 0 ? rollingUsable + filterWeatherDays({ ...search, from: new Date(Date.parse(first.day.date) + 86_400_000).toISOString().slice(0, 10) }, rows).usable : 0;
    const caveat = issue || failed ? " Some records couldn’t be checked." : linkedMissing ? " Some linked days lacked comparable readings." :
      newer > newerUsable ? " Some newer days lack comparable readings." : "";
    if (caveat && !issue && !failed && !linkedMissing) body.append(el("p", caveat.trim(), "weather-search-note"));
    const source = measuredRain ? " (station gauge; no snowfall recorded)" : search.estimate
      ? " (historical estimate)" : search.scope === "past" && first.day.source ? " (" + first.day.source + ")" : "";
    const note = issue || failed ? "Some records unavailable" : linkedMissing ? "Some linked days lack readings" :
      newer > newerUsable ? "Some newer days lack readings" : "";
    const preview = showMatch && !first.next?.length ? {
      value: first.values.join(" · "), date:first.day.date, source:first.day.source ?? "",
      kind: search.estimate ? "Historical estimate" : first.day.reportKind === "storm" ? "Measured within 24h" : "Measured",
      note, effect,
    } : null;
    const stationNames=new Set([first.day,...(first.next ?? []).map(item=>item.day)].filter(day=>day.kind==="station" && day.source).map(day=>day.source));
    const mixedStations=stationNames.size>1 ? " These readings come from more than one nearby station." : "";
    return { ...(showMatch ? { date: first.day.date, match: first.day } : {}), ...(preview ? { preview } : {}),
      message: direction + ": " + labelDate(first.day.date) + " · " + first.values.join(" · ")
      + source + (first.next?.length ? "; " + first.next.map(item =>
        labelDate(item.day.date) + " · " + item.values.join(" · ") + (item.day.kind === "estimate" ? " (historical estimate)" : item.day.source && stationNames.size>1 ? " ("+item.day.source+")" : "")).join("; ") : "")
      + (first.day.reportKind === "storm" ? " within 24 hours." : ".")
      + mixedStations + caveat + (!search.rolling && matches.length > 1 ? " " + (matches.length - 1) + " more in the card." : "") };
  }
  run.showResearch = (presentation, onOpen) => {
    request?.abort();
    panel.hidden = false;
    panel.removeAttribute("data-weather-match");
    panel.removeAttribute("data-last-snow");
    examples.hidden = true;
    const onlyCharts=Boolean(presentation.charts?.length && !presentation.tiles?.length && !presentation.detail);
    panel.toggleAttribute("data-chart-only",onlyCharts);
    title.textContent = onlyCharts ? cleanAskLanguage(presentation.charts[0]?.title) || "Chart" :
      cleanAskLanguage(presentation.title) || "Weather research";
    status.textContent = onlyCharts ? "" : cleanAskLanguage(presentation.place);
    status.classList.remove("weather-search-answer");
    paintWeatherResearch(body, presentation, onOpen);
  };
  run.showReadingContext = showReadingContext;
  return run;
}
