import { parseHomeUrlCommand, planHomeUrlCommand } from "./home-url-command.js";
import { mountWeatherWebMcp } from "./home-weather-webmcp.js";
import { createAskDomTools } from "./home-ask-dom.js";
import { validateAskCard } from "./home-ask-intent.js";
import { mountTabAgent } from "./home-tab-agent.js";
import { mountSurfGrid } from "./home-surf-grid.js";
import { marineRegion } from "./marine-regions.js";
import { fitHomeWeatherCard } from "./home-card-fit.js";
import { createAskAnnotations, findAskAnnotationTarget, inspectAskWeatherUi, normalizeAskAnnotations } from "./home-ask-annotations.js";
import { chatPlaceKey } from "./home-ask-saved.js";
import { mountUpcomingCalendarGrid } from "./home-calendar-grid.js";
import { mountHomeCalendar, mountUpcomingWeather, calendarForecastTime } from "./home-calendar.js";
import { mountHomeAsk } from "./home-ask.js";
import { outsideAskForecast, paintAskDay, readAskView } from "./home-ask-views.js";
import { mountHomeWeatherSearch } from "./home-weather-search.js";
import { askLocationPrefix, formatWeatherPath, formatAskCardPath, parseAskCardPath, parseWeatherLocationPath, weatherPathQuestion, parseKnotPath, parseWeatherPath, resolveWeatherDate, weatherSearchPagePath } from "./weather-path.js";
import { mountForecastCoach } from "./forecast-coach.js";
import { forecastPrecipitation, relevantAirQuality } from "./home-precipitation.js";
import { mountHomeSources } from "./home-sources.js";
import { homeTimelineLayer, journalTimelineEntries, mountHomeTimeline } from "./home-timeline.js";
import { mountHomeForecastHistory } from "./home-forecast-history.js";
import { homeForecastKey, raceHomeForecast, readHomeForecastCache, saveHomeForecastCache } from "./home-forecast-cache.js";
import { mountHomeDayCarousel } from "./home-day-carousel.js";
import { dismissWeatherPreviewWithin, inlineTodayWeatherChart, weatherAmountDetails, weatherAmountMark } from "./home-weather-preview.js";
import { homeHourlyStrip, mountHourlyTrack, homeHourlyBlockLabel } from "./home-day-tile.js";
import { mountPersonalHome } from "./ask-home.js";
import { activeProfile, profileFetch } from "./household.js";
import { readWeatherUnits, setWeatherTemperatureUnit, weatherTemperatureSuffix } from "./weather-units.js";
import { resolveLinkPlace, resolveMarineLinkPlace, resolvedPlaceLabel } from "./home-weather-link-place.js";
import { mountHomePlaces } from "./home-places.js";
import { bindWeatherLocation, detectedWeatherName, initialWeatherPlace, rememberNearbyWeatherPlace, rememberWeatherPlace, validWeatherPlace } from "./local-weather-location.js";
import { setWeatherPreviewEventHandler, setWeatherPreviewLightReader, todayWeatherTimeline } from "./home-weather-preview.js";
import { dateText, temp } from "./same-date-weather.js";
import { mountStormWatch } from "./home-storm-watch.js";
import { weatherIconLabels } from "./weather-icon.js";
import { moonGraphic, moonPhaseDescription, timeLabel } from "./sky.js";

const $ = (id) => document.getElementById(id);
const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (text, fn) => {
  const control = make("button", text);
  control.type = "button";
  control.addEventListener("click", fn);
  return control;
};
const key = "regardless.weather.saved-places.v1:" + activeProfile();
function readSaved() {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    return { places: data.places.map(validWeatherPlace).filter(Boolean).slice(0, 20), selected: validWeatherPlace(data.selected) };
  } catch {
    return { places: [], selected: null };
  }
}
const state = readSaved();
const query = new URLSearchParams(location.search);
const incomingUrlCommand = parseHomeUrlCommand(query);
let processedUrlCommand = false;
if (query.get("homeAction") === "journal") location.replace("./explore?" + query);
// A weather link describes the view, not the viewer or any private records.
const forecastSlugs = {
  gfs: "gfs_seamless", ecmwf: "ecmwf_ifs025", icon: "icon_seamless",
  gem: "gem_seamless", jma: "jma_seamless", ukmo: "ukmo_seamless", blend: "blend", "weather-gov": "weather-gov",
};
const pageSource = value => /^site-[a-z0-9][a-z0-9_-]{0,79}$/.test(value ?? "");
const forecastSlugOf = value => pageSource(value) ? value : Object.keys(forecastSlugs).find(key => forecastSlugs[key] === value);
const forecastSourceOf = slug => pageSource(slug) ? slug : forecastSlugs[slug] ?? "auto";
const dateKey = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? "") && Number.isFinite(Date.parse(value)) &&
  new Date(Date.parse(value)).toISOString().slice(0, 10) === value ? value : null;
const cellKey = value => /^(?:actual|latest|(?:[1-9]|10)d|year-\d{4})$/.test(value ?? "") ? value : null;
const timeKey = value => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?Z$/.test(value ?? "") && Number.isFinite(Date.parse(value))
  ? new Date(Date.parse(value)).toISOString().replace(".000Z", "Z") : null;
const viewKeys = ["day", "cell", "at", "from", "view", "hours", "days", "landscape", "forecast", "observations", "years", "mode"];
const appRoot = new URL("./", import.meta.url);
const incomingLocation = parseWeatherLocationPath("/" + location.pathname.slice(appRoot.pathname.length));
const relativePath = incomingLocation.path;
const unknownLinkQuestion = !incomingLocation.invalid ? weatherPathQuestion(relativePath) :
  /^\/here\//i.test(relativePath) ? weatherPathQuestion(relativePath.slice(5)) : null;
const linkedAsk = parseAskCardPath(relativePath);
const linkedCoast = linkedAsk?.view==="marine"
  ? marineRegion(incomingLocation.kind==="in" && incomingLocation.names?.length===1 ? incomingLocation.names[0] : query.get("coast")) : null;
const coastToday = coast => new Intl.DateTimeFormat("sv-SE",{
  timeZone:coast.timezone,year:"numeric",month:"2-digit",day:"2-digit",
}).format(new Date());
const incomingPin = incomingLocation.kind !== "here" && !linkedCoast;
const explicitCoordinates = query.get("latitude")?.trim() && query.get("longitude")?.trim() &&
  Number.isFinite(Number(query.get("latitude"))) && Number.isFinite(Number(query.get("longitude"))) &&
  Math.abs(Number(query.get("latitude"))) <= 90 && Math.abs(Number(query.get("longitude"))) <= 180;
let weatherLocationPrefix = incomingPin ? incomingLocation.prefix : explicitCoordinates
  ? "/at/" + Number(query.get("latitude")) + "/" + Number(query.get("longitude")) : "/here";
function weatherAddressPath(tail, prefix = weatherLocationPrefix) {
  return appRoot.pathname + prefix.slice(1) + (tail === "/" || !tail ? "" : "/" + tail.replace(/^\//, ""));
}
const pathView = parseWeatherPath(relativePath);
const startingAskCard = (linkedAsk?.view==="years" ? null : linkedCoast ? {...linkedAsk,location:linkedCoast.name} : linkedAsk) ?? (
  weatherSearchPagePath.test(relativePath) && (/\/past(?:\/|$)/i.test(relativePath) || /^\/(?:revisions|forecast-error|web-search)\//.test(relativePath))
    ? { view: "search", path: relativePath }
    : null
);
const startingKnot = parseKnotPath(relativePath);
const weatherSearchOpen = weatherSearchPagePath.test(relativePath) && !startingAskCard;
const linkedInput = pathView?.date ?? dateKey(query.get("day"));
const modeAlias = { "past-years": "years", years: "years", "forecast-history": "fields", history: "fields" };
const initialValue = key => pathView?.view[key] ?? (key === "forecast" ? startingAskCard?.model : undefined) ??
  (key === "view" ? modeAlias[query.get("mode")] ?? query.get("view") : query.get(key));
let preferredDatePath = pathView?.date ?? null;
let explicitForecastHistory = relativePath.split("/").includes("forecast-history");
let openingLink = linkedInput ? { input: linkedInput, day: null, from: dateKey(initialValue("from")) } : null;
let urlTouched = Boolean(pathView || startingAskCard) || viewKeys.some(key => query.has(key));
let chosenWeatherCell = linkedInput && cellKey(initialValue("cell"))
  ? { day: null, band: cellKey(initialValue("cell")), at: timeKey(initialValue("at")) } : null;
let followedWeatherCell = Boolean(chosenWeatherCell?.at);
let unavailableLinkedDate;
function clearUnavailableLinkedDate() {
  if (!unavailableLinkedDate) return;
  unavailableLinkedDate = null;
  $("home-link-date-note").hidden = true;
}
let weatherDay, weatherLeft, weatherLocalToday, viewQueued = false, weatherView;
const initialView = {
  view: initialValue("view") ?? (urlTouched ? "fields" : undefined),
  hours: Number(initialValue("hours")),
  days: Number(initialValue("days")),
  landscape: initialValue("landscape") ?? (urlTouched ? "valley" : undefined),
  years: initialValue("years"),
};
const initialSources = urlTouched
  ? { forecastSource: forecastSourceOf(initialValue("forecast")), observationSource: initialValue("observations") ?? "auto" }
  : {};
function markWeatherCell() {
  for (const host of [$("home-forecast-history"), $("home-period-chart")]) {
    for (const marked of host.querySelectorAll("[data-weather-cell-selected]")) {
      marked.removeAttribute("data-weather-cell-selected");
    }
    if (!chosenWeatherCell || chosenWeatherCell.day !== weatherDay) continue;
    const { at, band, day } = chosenWeatherCell;
    if (Boolean(at) !== (host.id === "home-period-chart")) continue;
    const selected = [...host.querySelectorAll("button[data-weather-cell]")].find(cell =>
      cell.dataset.weatherCell === band &&
      (at ? timeKey(cell.dataset.forecastColumn) === at : cell.dataset.forecastColumn === day));
    if (!selected) continue;
    selected.setAttribute("data-weather-cell-selected", "");
    if (followedWeatherCell && at && selected.offsetWidth) {
      followedWeatherCell = false;
      const rail = $("home-period-hours").parentElement;
      const x = selected.getBoundingClientRect(), w = rail.getBoundingClientRect();
      if (x.left < w.left || x.right > w.right) rail.scrollLeft += x.left - w.left;
    }
  }
}
function writeWeatherLink() {
  if (calendarReturn || $("home-calendar-open").getAttribute("aria-expanded") === "true") return;
  if (weatherSearchOpen || askShowingSearch || askShowingDetail || !urlTouched || openingLink || unavailableLinkedDate || !weatherDay || document.body.classList.contains("home-knots-open")) return;
  const choice = sources.query();
  const url = new URL(location.href);
  const next = {
    day: weatherDay,
    cell: chosenWeatherCell?.day === weatherDay ? chosenWeatherCell.band : null,
    at: chosenWeatherCell?.day === weatherDay ? chosenWeatherCell.at : null,
    from: weatherLeft && weatherLeft !== weatherDay && Date.parse(weatherLeft) !== Date.parse(weatherLocalToday) - 86_400_000 ? weatherLeft : null,
    view: weatherView?.view !== "fields" || explicitForecastHistory ? weatherView?.view : null,
    hours: weatherView?.hours || null,
    days: weatherView?.days !== 10 ? weatherView?.days : null,
    landscape: weatherView?.landscape !== "valley" ? weatherView?.landscape : null,
    forecast: forecastSlugOf(choice.forecastSource),
    observations: choice.observationSource !== "auto" ? choice.observationSource : null,
    years: weatherView?.years,
  };
  const datePath = preferredDatePath && resolveWeatherDate(preferredDatePath, weatherLocalToday) === weatherDay
    ? preferredDatePath : weatherDay;
  url.pathname = weatherAddressPath(formatWeatherPath(datePath, next));
  for (const key of viewKeys) url.searchParams.delete(key);
  if (url.href !== location.href) {
    try { history.replaceState(history.state, "", url); } catch { /* Keep the view usable if the browser throttles URL updates. */ }
  }
}
function queueWeatherLink() {
  if (viewQueued) return;
  viewQueued = true;
  queueMicrotask(() => {
    viewQueued = false;
    markWeatherCell();
    writeWeatherLink();
  });
}
function recordWeatherView() {
  const next = revisionCard.view();
  if (weatherView && (weatherView.view !== next.view || weatherView.hours !== next.hours)) {
    chosenWeatherCell = null;
    followedWeatherCell = false;
  }
  weatherView = next;
  urlTouched = true;
  queueWeatherLink();
}
const remembered = initialWeatherPlace({skipNearbyCache:true});
let spot = remembered ?? state.selected ?? initialWeatherPlace({rememberedOnly:true}) ?? null;
let forecast, forecastRequest, forecastError, shown;
let calendarEvent, calendarReturn, calendarSelecting = false;
let askShowingSearch = false;
let urlTouchedByAsk = false;
let manualWeatherChoice = false;
let askShowingDetail = Boolean(startingAskCard);
let groundTerrain, appliedElevation;
const terrainCache = new Map();
let outlookHours = new Map();
let recordedToday;
let todayObservations;
let hourlyRequest, hourlyShown;
let releaseHourly = () => {};
const pastHours = new Map();
const placeDialog = $("home-places");
let timelineOpen = false;
const forecastOptions = $("home-forecast-menu");
const forecastOptionsButton = $("home-forecast-menu-toggle");
for (const button of forecastOptions.querySelectorAll("[data-temperature-unit]")) {
  const unit = button.dataset.temperatureUnit;
  button.setAttribute("aria-pressed", String(unit === readWeatherUnits().temperature));
  button.addEventListener("click", () => {
    if (unit === readWeatherUnits().temperature) return;
    if (setWeatherTemperatureUnit(unit)) location.reload();
    else {
      const status = forecastOptions.querySelector("[data-weather-unit-status]");
      status.hidden = false;
      status.textContent = "This browser wouldn’t save your temperature preference.";
    }
  });
}
function fitForecastOptions() {
  if (forecastOptions.hidden) return;
  const viewport = window.visualViewport;
  const viewportBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  const cardBottom = forecastOptions.closest(".home-forecast-primary")?.querySelector(".home-sky")?.getBoundingClientRect().bottom ?? viewportBottom;
  const bottom = Math.min(viewportBottom, cardBottom);
  const top = forecastOptions.getBoundingClientRect().top;
  forecastOptions.style.setProperty("--forecast-menu-available", `${Math.max(0, Math.floor(bottom - top - 12))}px`);
}
window.addEventListener("resize", fitForecastOptions);
window.addEventListener("scroll", fitForecastOptions, { passive: true });
window.visualViewport?.addEventListener("resize", fitForecastOptions);
window.visualViewport?.addEventListener("scroll", fitForecastOptions, { passive: true });
function openForecastOptions(open, focus = false) {
  forecastOptions.hidden = !open;
  if (open) fitForecastOptions();
  forecastOptionsButton.setAttribute("aria-expanded", String(open));
  if (focus) {
    if (!open) forecastOptionsButton.focus();
    else if (document.body.classList.contains("home-knots-open")) $("knot-query").focus();
    else (forecastOptions.querySelector("[data-history-mode][aria-pressed=true]") ?? forecastOptions.querySelector("button"))?.focus();
  }
}
forecastOptionsButton.addEventListener("click", () => openForecastOptions(forecastOptions.hidden, true));
document.addEventListener("click", (event) => {
  if (!forecastOptions.hidden && !event.target.closest(".home-date-tools")) openForecastOptions(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !forecastOptions.hidden) {
    event.preventDefault();
    openForecastOptions(false, true);
  }
});
for (const id of ["home-week-jump", "home-week-today"]) $(id).addEventListener("click", () => openForecastOptions(false, true));
forecastOptions.addEventListener("click", (event) => {
  if (event.target.closest("button[data-history-mode], button[data-period], button[data-horizon], button[data-outlook-scene], [data-source-options] button"))
    openForecastOptions(false, true);
});

const now = $("home-now");
const weatherCard = now.closest(".home-sky");
const weatherGrid = $("home-week");
const sizeHeaderArt = () => {
  if (weatherCard.dataset.homeMode === "knots") return;
  const response = weatherCard.querySelector("#home-ask-result:not([hidden]), #home-weather-search:not([hidden])");
  const edge = response ? response.offsetTop + 70 : weatherGrid.hidden ? now.offsetTop + now.offsetHeight : weatherGrid.offsetTop;
  const height = Math.max(0, edge);
  weatherCard.style.setProperty("--home-sky-art-height", height + "px");
};
const headerArtLayout = new ResizeObserver(sizeHeaderArt);
headerArtLayout.observe(weatherCard);
headerArtLayout.observe(now);
fitHomeWeatherCard(weatherCard,document.querySelector(".home-scroll"));
const placeStatus = $("home-places-status");
const status = $("home-status");
const spotKey = ({ latitude, longitude }) => latitude.toFixed(4) + "," + longitude.toFixed(4);
const elevationParams = (place) => Number.isFinite(place.elevation) ? { elevation: place.elevation } : {};
const effectiveElevation = (place) => place?.elevation ?? (place === spot ? appliedElevation : undefined);
const forecastElevationParams = (place) => {
  const elevation = effectiveElevation(place);
  return Number.isFinite(elevation) ? { elevation } : {};
};
const forecastPlaceKey = place => spotKey(place) + ":" + (effectiveElevation(place) ?? "terrain");
const params = (extra) =>
  new URLSearchParams({ latitude: spot.latitude, longitude: spot.longitude, timezone: spot.timezone, name: spot.name, region: spot.region ?? "", ...extra });
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: spot?.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function fetchData(path, signal, body, priority = "auto") {
  const [route, args] = path.split("?", 2);
  if (args && ["homeForecast", "homeForecastHistory"].includes(route)) {
    const values = new URLSearchParams(args);
    if (pageSource(values.get("forecastSource"))) {
      if (values.get("observationsOnly") === "1") {
        values.delete("forecastSource");
        path = route + "?" + values;
      } else path = (route === "homeForecast" ? "homePageCaptureForecast?" : "homePageCaptureHistory?") + args;
    }
  }
  const privateData = !["pinTerrain?", "homeForecastContext?", "homeForecast?", "homePastWeather?", "homeWeatherAnniversaries?", "homeForecastHistory?", "astronomyDay?", "homeSurfForecast?"].some(
    (prefix) => path.startsWith(prefix),
  );
  const opts = { signal, priority, headers: { Accept: "application/json" } };
  if (body !== undefined) {
    opts.method = "POST";
    opts.headers["Content-Type"] = "application/json";
    opts.headers["X-Regardless-Local"] = "1";
    opts.body = JSON.stringify(body);
  }
  const r = await (privateData ? profileFetch("./" + path, opts) : fetch("./" + path, opts));
  if (!r.ok) {
    const issue = await r.json().catch(() => null);
    if ((path === "planHomeAsk" || path === "saveCalendarEvent" && r.status === 400 || typeof issue?.code === "string" && issue.code.startsWith("weather_archive_")) && typeof issue?.error === "string")
      throw Object.assign(new Error(issue.error),
        path === "planHomeAsk" ? { askStatusCode:r.status,
          ...(r.status===422 && typeof issue.rejectedReply==="string" ? {rejectedReply:issue.rejectedReply.slice(0,2000)} : {}) } : {});
    if(path==="planHomeAsk")throw Object.assign(new Error("Couldn’t reach the selected model."),{askStatusCode:r.status});
    throw new Error("Weather provider didn’t respond. Try again.");
  }
  return r.json();
}

async function runNativeAsk(input,signal,onProgress) {
  const response=await profileFetch("./planHomeAsk",{method:"POST",signal,headers:{
    Accept:"application/x-ndjson","Content-Type":"application/json","X-Regardless-Local":"1",
  },body:JSON.stringify({...input, temperatureUnit:readWeatherUnits().temperature})});
  if(!response.ok) {
    const issue=await response.json().catch(()=>null);
    throw Object.assign(new Error(typeof issue?.error==="string" ? issue.error : "Claude Code couldn’t start this session."),{askStatusCode:response.status});
  }
  if(!response.headers.get("content-type")?.includes("application/x-ndjson")) return {...await response.json(),domChanges:0,chartChanges:0,viewportChanges:0,appliedAnnotations:[]};
  if(!response.body) throw Error("No response from Claude Code.");
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let rest="";
  const appliedAnnotations=[];
  let domChanges=0, chartChanges=0, viewportChanges=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done) break;
      rest+=decoder.decode(value,{stream:true});
      const lines=rest.split("\n");
      rest=lines.pop()??"";
      if(rest.length>65_000 || lines.some(line=>line.length>65_000))throw Error("Claude Code returned an oversized event.");
      for(const line of lines){
        const event=JSON.parse(line);
        if(event?.type==="progress") onProgress(event);
        else if(event?.type==="ui-request" && typeof event.key==="string" && typeof event.id==="string" && event.request) {
          const {tool,...args}=event.request;
          let result={};
          if(tool==="inspect-ui") result=weatherUi.inspect(args);
          if(tool==="dom-script") {
            result=await weatherUi.script(args.code,signal);
            const outcome=result.status==="complete" ? (result.changed ? result.changed+" verified changes" : "No visible change") :
              result.status==="timeout" || result.error==="Script timed out." ? "JavaScript sandbox stopped a long-running script" :
              result.status==="script-error" ? "The script returned an error" : "The script did not complete";
            if(!signal.aborted)onProgress({label:"Live JavaScript result",detail:outcome});
            if(result.status==="complete"){
              domChanges+=result.changed ?? 0;
              chartChanges+=result.chartsChanged ?? 0;
              viewportChanges+=result.viewportChanges ?? 0;
            }
          }
          if(tool==="annotate-ui") {
            const [annotation]=normalizeAskAnnotations([args]);
            if(annotation && weatherUi.apply(annotation)) { appliedAnnotations.push(annotation);result={applied:true}; }
          }
          await profileFetch("./nativeAskUiResult",{method:"POST",signal,headers:{"Content-Type":"application/json","X-Regardless-Local":"1"},
            body:JSON.stringify({key:event.key,id:event.id,result})});
        }
        else if(event?.type==="error") throw Error(event.message ?? "Claude Code couldn’t complete the request.");
        else if(event?.type==="result") return {...event,domChanges,chartChanges,viewportChanges,appliedAnnotations:normalizeAskAnnotations(appliedAnnotations)};
      }
    }
  } finally { await reader.cancel(); }
  throw Error("Claude Code stopped before returning an answer.");
}

function persist() {
  try {
    localStorage.setItem(key, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

const requestedHistoryWarm = new Set();
function warmViewedHistory(place) {
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname) ||
    document.documentElement.dataset.runtime==="browser") return;
  const {latitude,longitude,timezone}=place;
  const key=[latitude,longitude,timezone].join("/");
  if(requestedHistoryWarm.has(key))return;
  if(requestedHistoryWarm.size>=4)requestedHistoryWarm.delete(requestedHistoryWarm.values().next().value);
  requestedHistoryWarm.add(key);
  void fetchData("warmHomeHistory",undefined,{latitude,longitude,timezone}).then(reply=>{
    if(reply?.queued!==true)requestedHistoryWarm.delete(key);
  }).catch(()=>requestedHistoryWarm.delete(key));
}
function select(value, pin = false, remember = true, load = true, keepAsk = false) {
  if (calendarEvent && !calendarSelecting) closeCalendarForecast(false);
  const next = validWeatherPlace(value);
  if (!next) return;
  if (!spot || spotKey(spot) !== spotKey(next) || spot.timezone !== next.timezone) {
    delete weatherCard.dataset.weatherDates;
    delete weatherCard.dataset.weatherClock;
  }
  spot = next;
  document.body.classList.remove("home-no-place", "home-link-place-pending");
  $("home-copy-place-link").hidden = false;
  appliedElevation = groundTerrain = undefined;
  if (remember) rememberWeatherPlace(spot);
  if (pin) {
    state.selected = spot;
    const index = state.places.findIndex(place => spotKey(place) === spotKey(spot));
    if (index >= 0 && state.places[index].elevation !== spot.elevation) {
      const { elevation: _elevation, ...favorite } = state.places[index];
      state.places[index] = { ...favorite, ...elevationParams(spot) };
    }
    persist();
  }
  $("home-place").textContent = spot.name;
  $("home-surf-open").hidden = false;
  if (weatherCard.hasAttribute("data-surf") && !keepAsk) queueMicrotask(()=>{
    if(weatherCard.hasAttribute("data-surf") && spot===next) openSurfGrid(null,null,true);
  });

  if (document.documentElement.dataset.runtime !== "browser") {
    sources.setPageSources([], null);
    const point = spot;
    void fetchData("homePageCaptureSources?" + params({})).then(result => {
      if (spot === point) sources.setPageSources(result.sources, result.automatic ?? []);
    }).catch(() => {
      if (spot === point) sources.setPageSources([], []);
    });
  }
  if (weatherSearchOpen) { void runWeatherSearch(); return; }
  if (!keepAsk) homeAsk.placeChanged(chatPlaceKey(spotKey(spot) + "/" + spot.timezone));
  personalHome.render();
  if (load) void loadForecast();
  stormWatch.placeChanged();
  if (incomingUrlCommand && !processedUrlCommand) queueMicrotask(()=>void runIncomingUrlCommand(incomingUrlCommand));
}

const journalLayer = (title, empty, outfitsOnly = false) => ({
  title,
  empty,
  async load({ date, timezone, latitude, longitude }, signal) {
    const query = new URLSearchParams({ date, timezone, latitude, longitude });
    const result = await fetchData("getPersonalWeather?" + query, signal);
    return { entries: journalTimelineEntries(result.entries, outfitsOnly), truncated: result.truncated };
  },
});
const timeline = mountHomeTimeline({
  root: $("home-timeline"),
  layers: {
    log: journalLayer("Your recordings", "Nothing recorded here on this date."),
    outfits: journalLayer("What you wore", "No outfit recorded here on this date.", true),
  },
  onOpenChange(open) {
    timelineOpen = open;
    if (!open) carousel.refresh();
  },
});

const sources = mountHomeSources(activeProfile(), (key) => {
  urlTouched = true;
  queueWeatherLink();
  if (!spot) return;
  if (key === "forecastSource") {
    const selected = sources.query().forecastSource;
    if (selected === "weather-gov" || pageSource(selected)) {
      revisionCard.showDailyHistory();
      recordWeatherView();
    }
    void loadForecast({ keepDay: true, replaceSource: true });
  }
  else {
    shown = null;
    carousel.reloadPast();
  }
}, initialSources);

const revisionCard = mountHomeForecastHistory({
  load: (end, signal, priority) => fetchData("homeForecastHistory?" + params({ ...sources.query(), ...forecastElevationParams(spot), end, includeActuals: "0" }), signal, undefined, priority),
  loadYears: (bounds, signal) => fetchData("homeWeatherAnniversaries?" + params(bounds), signal),
  loadPeriod: (date, size, signal) =>
    fetchData("homeForecastHistory?" + params({ ...sources.query(), ...forecastElevationParams(spot), periodDate: date, periodHours: size }), signal),
  timezone: () => spot?.timezone,
  selectDate: (date) => carousel.selectFromHistory(date),
  initial: initialView,
  onViewChange: recordWeatherView,
  onZoomChange: () => carousel.resizeForZoom(),
});
weatherView = revisionCard.view();
const carousel = mountHomeDayCarousel({
  previewDate: (day, localToday) => revisionCard.headerPreview(day, localToday)?.model,
  read: (end, count, signal, priority) => fetchData("homePastWeather?" + params({ ...sources.query(), end, count }), signal, undefined, priority),
  showDay(day, localToday) {
    if (!openingLink && weatherDay && weatherDay !== day.date) {
      clearUnavailableLinkedDate();
      urlTouched = true;
      if (chosenWeatherCell?.day !== day.date) chosenWeatherCell = null;
    }
    if (calendarEvent && !calendarReturn && !calendarSelecting && weatherDay === calendarEvent.date && day.date !== calendarEvent.date) closeCalendarForecast(false);
    weatherDay = day.date;
    weatherLocalToday = localToday;
    queueWeatherLink();
    renderSelectedDay(day, localToday);
    if (weatherCard.dataset.askFace === "match") runWeatherSearch.showReadingContext(day);
    renderSunMoon(day.date);
    timeline.select({ date: day.date, placeKey: spotKey(spot), ...spot });

  },
  showHistory(geometry) {
    weatherLeft = geometry.visible[0];
    queueWeatherLink();
    if (timelineOpen || !spot) return;
    if (geometry.visible.length) weatherCard.dataset.weatherDates = "";
    const modelNow = forecast?.stale ? null : forecast?.current;
    const current = recordedToday?.date === today()
      ? { ...recordedToday, observed: true,
          condition: recordedToday.condition || modelNow?.condition,
          daylight: modelNow?.daylight,
          denseFog: /fog/i.test(recordedToday.condition ?? "") && Number.isFinite(recordedToday.currentVisibilityKm) &&
            recordedToday.currentVisibilityKm <= .402336,
          estimatedSky: !recordedToday.condition && Boolean(modelNow?.condition) }
      : modelNow && { ...modelNow, source: (forecast.source ?? "Open-Meteo") + " · Current estimate" };
    const choice = sources.query();
    // Daily forecasts do not depend on recording provenance. Only the period request includes both.
    revisionCard.show(forecastPlaceKey(spot) + ":" + spot.timezone + ":" + choice.forecastSource, { ...geometry, current, outlookHours, todayDetail, ...choice });
  },
});

const watchPanel = $("home-storm-watch");
const stormWatch = mountStormWatch({
  panel: watchPanel, badge: $("home-storm-unread"), announcer: $("home-watch-announcement"),
  profile: activeProfile(), place: () => spot, placeKey: place => Number.isFinite(effectiveElevation(place)) ? forecastPlaceKey(place) : spotKey(place), source: () => sources.query().forecastSource,
  fetchForecast: (place, forecastSource, signal) => fetchData("homeForecast?" + new URLSearchParams({
    latitude: place.latitude, longitude: place.longitude, timezone: place.timezone, name: place.name, forecastSource, ...forecastElevationParams(place),
  }), signal),
  showDate(date) {
    if (carousel.reveal(date)) showInsight(null, false);
    else watchPanel.querySelector("[data-watch-status]").textContent = "This date isn’t in the displayed forecast.";
  },
});
const watchTrigger = $("home-watch-open");
function showInsight(open, moveFocus = true) {
  if (open && !spot) return places.open();
  watchPanel.hidden = !open;
  watchTrigger.setAttribute("aria-expanded", String(Boolean(open)));
  if (open) stormWatch.render();
  if (moveFocus) (open ? watchPanel.querySelector("h2") : forecastOptionsButton).focus();
}
watchTrigger.addEventListener("click", () => {
  openForecastOptions(false);
  showInsight(watchPanel.hidden ? watchPanel : null);
});
watchPanel.querySelector("[data-close-insight]").addEventListener("click", () => showInsight(null));
$("home-compare-open").addEventListener("click", () => {
  openForecastOptions(false, true);
  if (!spot) return places.open();
  showInsight(null, false);
  revisionCard.toggleYears();
  recordWeatherView();
});
document.querySelector("[data-year-exit]").addEventListener("click", () => {
  revisionCard.toggleYears(false);
  recordWeatherView();
  forecastOptionsButton.focus();
});

for (const id of ["home-forecast-history", "home-period-chart"]) {
  const host = $(id);
  new MutationObserver(markWeatherCell).observe(host, { childList: true, subtree: true });
  host.addEventListener("click", event => {
    const target = event.target.closest?.("button[data-weather-cell]");
    if (!target || !host.contains(target)) return;
    const band = cellKey(target.dataset.weatherCell);
    const at = id === "home-period-chart" ? timeKey(target.dataset.forecastColumn) : null;
    const day = at ? weatherDay : dateKey(target.dataset.forecastColumn);
    if (!day || !band) return;
    clearUnavailableLinkedDate();
    chosenWeatherCell = { day, band, at };
    followedWeatherCell = false;
    urlTouched = true;
    queueWeatherLink();
  }, true);
}
$("home-days").addEventListener("click", event => {
  const button = event.target.closest("li[data-date] button");
  if (!button) return;
  const day = dateKey(button.parentElement.dataset.date);
  const entry = day && carousel.entry(day);
  const band = entry && weatherLocalToday && revisionCard.headerPreview(entry, weatherLocalToday)?.band;
  manualWeatherChoice = true;
  openingLink = null;
  clearUnavailableLinkedDate();
  chosenWeatherCell = band ? { day, band, at: null } : null;
  followedWeatherCell = false;
  urlTouched = true;
  queueWeatherLink();
}, true);
for (const id of ["home-today", "home-week-today"]) $(id).addEventListener("click", () => {
  closeUpcomingGrid();
  closeCalendarForecast(false);
  manualWeatherChoice = true;
  openingLink = null;
  preferredDatePath = "today";
  clearUnavailableLinkedDate();
  chosenWeatherCell = null;
  urlTouched = true;
  queueWeatherLink();
}, true);

const coachButton = $("forecast-coach-open");
const coach = mountForecastCoach({
  root: $("forecast-coach"),
  track: $("home-day-track"),
  grid: $("home-forecast-history"),
  prepare() {
    if (timelineOpen) timeline.close();
    showInsight(null, false);
    return revisionCard.prepareTutorial();
  },
  returnFocus: coachButton,
});
coachButton.addEventListener("click", () => {
  if (coachButton.getAttribute("aria-expanded") === "true") coach.close();
  else {
    openForecastOptions(false);
    coach.open();
  }
});



const knotSwitch = $("home-knot-switch");
const knotPanel = $("home-knot-panel");
const homeScroll = knotPanel.closest(".home-scroll");
let knotTurn = 0;
let knotSetup, knotLibrary;
let weatherAddress;
let weatherScrollTop = 0;
let knotCardGeometry;
function measureKnotSide(directLink = false) {
  const paintedRows = Number.parseInt(getComputedStyle(weatherGrid).getPropertyValue("--history-rows"), 10);
  const provisional = directLink && (!$("home-forecast-history").firstElementChild || paintedRows < 4);
  const height = provisional ? Math.max(weatherCard.offsetHeight, Math.min(innerHeight - 25, 778)) : weatherCard.offsetHeight;
  const style = getComputedStyle(weatherCard);
  const rows = provisional ? Math.max(8, revisionCard.view().days + 1) : Math.max(4, paintedRows || 8);
  const previous = knotPanel.dataset.rows;
  knotPanel.dataset.rows = String(rows);
  weatherCard.style.setProperty("--knot-card-height", height + "px");
  knotCardGeometry = {
    weekTop: provisional ? 168 : weatherGrid.hidden ? now.offsetTop + now.offsetHeight : weatherGrid.offsetTop,
    bottom: (provisional ? height - 2 : weatherCard.clientHeight) - Number.parseFloat(style.paddingBottom),
    header: $("home-days").offsetHeight || 35,
  };
  if (previous && previous !== knotPanel.dataset.rows) knotPanel.dispatchEvent(new Event("knot-rows-changed"));
}
function fitKnotSide() {
  const { weekTop, bottom, header } = knotCardGeometry;
  const height = bottom - knotPanel.offsetTop;
  knotPanel.style.setProperty("--knot-panel-height", Math.max(120, height) + "px");
  const summary = Math.max(weekTop - knotPanel.offsetTop, Math.min(140, height / 2));
  knotPanel.style.setProperty("--knot-summary-height", Math.max(82, Math.min(height - 92, summary)) + "px");
  knotPanel.style.setProperty("--knot-column-head", header + "px");
}
function loadKnots() {
  return knotSetup ??= import("./knot.js").catch(error => { knotSetup = null; throw error; });
}
async function setKnotFace(toKnots, linked = null, fromAsk = false) {
  if (knotPanel.hidden !== toKnots) return;
  const turn = ++knotTurn;
  if (toKnots) {
    closeUpcomingGrid();
    closeSurfGrid();
    if (fromAsk) clearAskView();
    else homeAsk.dismiss();
    measureKnotSide(Boolean(linked));
    weatherAddress = new URL(location.href);
    if (linked) weatherAddress.pathname = appRoot.pathname;
    coach.close();
    weatherScrollTop = homeScroll.scrollTop;
    carousel.pauseView();
  }
  openForecastOptions(false);
  knotPanel.hidden = !toKnots;
  weatherCard.dataset.homeMode = toKnots ? "knots" : "weather";
  document.body.classList.toggle("home-knots-open", toKnots);
  forecastOptionsButton.setAttribute("aria-label", toKnots ? "Knot options" : "Forecast options");
  knotSwitch.setAttribute("aria-label", toKnots ? "Switch to Weather mode" : "Switch to Knot mode");
  knotSwitch.querySelector("[data-mode-knot]").toggleAttribute("hidden", toKnots);
  knotSwitch.querySelector("[data-mode-weather]").toggleAttribute("hidden", !toKnots);
  if (!linked) knotSwitch.focus({ preventScroll: true });
  if (!toKnots) {
    if (weatherAddress) history.replaceState(history.state, "", weatherAddress);
    weatherCard.removeAttribute("aria-label");
    weatherCard.setAttribute("aria-labelledby", "home-place-name");
    carousel.resumeView();
    homeScroll.scrollTop = weatherScrollTop;
    sizeHeaderArt();
    return;
  }
  fitKnotSide();
  weatherCard.removeAttribute("aria-labelledby");
  weatherCard.setAttribute("aria-label", "Knots");
  try {
    knotLibrary = await loadKnots();
    if (turn !== knotTurn || knotPanel.hidden) return;
    if (linked?.knot) knotLibrary.showLinkedKnot(linked.knot, linked.step);
    knotLibrary.revealSelectedKnot();
    updateKnotAddress();
  } catch {
    if (turn !== knotTurn || knotPanel.hidden) return;
    await setKnotFace(false, linked);
    $("home-status").textContent = "Couldn’t open the knots. Try again.";
  }
}
function updateKnotAddress() {
  if (knotPanel.hidden || !knotLibrary) return;
  const url = new URL(location.href);
  url.pathname = appRoot.pathname + knotLibrary.currentKnotPath().slice(1);
  if (location.href !== url.href) {
    try { history.replaceState(history.state, "", url); } catch { /* Stay on the card if the URL cannot change. */ }
  }
}
knotPanel.addEventListener("knot-selection-changed", updateKnotAddress);
knotSwitch.addEventListener("click", () => void setKnotFace(knotPanel.hidden));
const warmKnots = () => { void loadKnots().catch(() => {}); };
knotSwitch.addEventListener("pointerenter", warmKnots, { once: true, passive: true });
knotSwitch.addEventListener("focus", warmKnots, { once: true });
function scheduleKnotWarmup() {
  if (navigator.connection?.saveData) return;
  if ("requestIdleCallback" in window) window.requestIdleCallback(warmKnots);
  else setTimeout(warmKnots, 1000);
}
if (document.readyState === "complete") scheduleKnotWarmup();
else window.addEventListener("load", scheduleKnotWarmup, { once: true });

const sunMoon = $("home-sun-moon");
const skyCache = new Map();
let skyKey;
const skyPending = new Map();
function readDaySky(date) {
  const key = spotKey(spot) + "/" + spot.timezone + "/" + date;
  const saved = skyCache.get(key);
  if (saved) return Promise.resolve(saved);
  if (skyPending.has(key)) return skyPending.get(key);
  const request = fetchData("astronomyDay?" + params({ date }))
    .then(day => {
      if (day.date !== date) return null;
      skyCache.set(key, day);
      if (skyCache.size > 48) skyCache.delete(skyCache.keys().next().value);
      return day;
    })
    .finally(() => skyPending.delete(key));
  skyPending.set(key, request);
  return request;
}
setWeatherPreviewLightReader(readDaySky);
const horizonTimes = [["sunrise", "Sunrise"], ["sunset", "Sunset"], ["moonrise", "Moonrise"], ["moonset", "Moonset"]];
const horizonSlots = new Map([...sunMoon.querySelectorAll("[data-sky-event]")].map(slot => [slot.dataset.skyEvent, slot]));
function renderSunMoon(date) {
  const key = spotKey(spot) + "/" + spot.timezone + "/" + date;
  if (key === skyKey) return;
  skyKey = key;
  const write = (event, label, value, spoken = value) => {
    const slot = horizonSlots.get(event);
    slot.querySelector("span").textContent = value.replace(/\s*([AP])M$/i, (_, letter) => letter.toLowerCase());
    slot.setAttribute("aria-label", spoken ? label + ": " + spoken : label);
    slot.toggleAttribute("data-sky-loading", value === "");
  };
  for (const [event, label] of horizonTimes) write(event, label, "");
  const phase = sunMoon.querySelector(".home-moon-phase");
  phase.replaceChildren(make("i"));
  phase.toggleAttribute("data-phase-pending", true);
  phase.setAttribute("aria-hidden", "true");
  phase.removeAttribute("aria-label");
  sunMoon.setAttribute("aria-busy", "true");
  const show = day => {
    if (day.date !== date || skyKey !== key) return;
    for (const [event, label] of horizonTimes) {
      const instant = day[event + "At"];
      const valid = typeof instant === "string" && Number.isFinite(Date.parse(instant));
      const kind = event.endsWith("rise") ? "rise" : "set";
      const state = day.sunState === "polar-day" ? "Sun stays above the horizon" :
        day.sunState === "polar-night" ? "Sun stays below the horizon" : "No crossing on this date";
      write(event, label, valid ? timeLabel(instant, day, kind) : "—",
        valid ? undefined : instant === null ? (event.startsWith("sun") ? state : "No crossing on this date") : "Unavailable");
    }
    if (day.moon) {
      const description = moonPhaseDescription(day.moon);
      phase.removeAttribute("data-phase-pending");
      phase.removeAttribute("aria-hidden");
      phase.setAttribute("role", "img");
      phase.setAttribute("aria-label", "Moon phase: " + description);
      phase.title = description;
      phase.replaceChildren(moonGraphic(day.moon, { showTrend: true }));
    }
    sunMoon.removeAttribute("aria-busy");
  };
  const unavailable = () => {
    if (skyKey !== key) return;
    sunMoon.removeAttribute("aria-busy");
    for (const [event, label] of horizonTimes) write(event, label, "—", "Unavailable");
  };
  readDaySky(date).then(day => { if (day) show(day); else unavailable(); }).catch(unavailable);
}

function todayDetail(day, detail) {
  const date = day.date;
  const timezone = spot.timezone;
  const now = new Date();
  const choice = sources.query();
  const forecastHours = day.hourly;
  const query = params({ ...choice, periodDate: date, periodHours: 1, observationsOnly: "1" });
  const signal = forecastRequest?.signal;
  const key = String(query);
  const timeline = todayWeatherTimeline(forecastHours, null, date, timezone, now);
  return {
    day, date, label: "Today · Readings and forecast",
    ...detail, source: detail?.source ?? (detail?.day?.observed ? undefined : day.source ?? forecast?.source), timeline, hourly: timeline.hourly, showHourly: true, readingsLoading: true,
    loadTimeline: () => {
      // A grid cell and hourly tiles share this one read. Don't query the station on hover.
      if (!todayObservations || todayObservations.key !== key || todayObservations.signal !== signal ||
          +now - todayObservations.at >= 5 * 60_000) {
        const request = { key, signal, at: +now, result: fetchData("homeForecastHistory?" + query, signal) };
        todayObservations = request;
        void request.result.catch(() => { if (todayObservations === request) todayObservations = undefined; });
      }
      return todayObservations.result.then((report) => todayWeatherTimeline(forecastHours, report, date, timezone, now));
    },
  };
}

function renderInlineToday(day, key, panel, hourWindow, nextDay) {
  const detail = todayDetail(day);
  const region = make("div", null, "home-today-graphs");
  region.setAttribute("role", "region");
  region.setAttribute("aria-label", "Today’s weather graphs");
  panel.after(region);
  const strip = panel.querySelector(".home-hourly");
  const cards = [...strip.querySelectorAll(".home-hour[data-hour-index]")];
  const firstHour = Number(cards[0]?.dataset.hourIndex);
  const offset = hourWindow.firstHour;
  const nextHours = nextDay?.hourly?.length === 24 ? nextDay.hourly : Array(24).fill(null);
  let previousHours = Array(-offset).fill(null);
  const stride = 2;
  const atHour = hour => cards[(hour - firstHour) / stride];
  let timeline = detail.timeline, astronomy, loading = true, lastWidth, graph, frame = 0, activeCard;
  const solarDays = new Map();
  function highlight(index) {
    const card = index === null ? undefined : atHour(index);
    if (activeCard === card) return;
    activeCard?.removeAttribute("data-graph-hour");
    activeCard = card;
    activeCard?.setAttribute("data-graph-hour", "");
  }
  function syncWindow() {
    const first = cards[0]?.getBoundingClientRect();
    const viewport = strip.getBoundingClientRect();
    const edge = region.getBoundingClientRect().left;
    if (!first?.width || !viewport.width) return;
    graph?.syncHourCards?.({
      center: first.left - edge + first.width / 2,
      step: first.width,
      left: viewport.left - edge,
      right: viewport.right - edge,
      firstHour: firstHour - offset, stride,
    });
  }
  function showHour(index) {
    const first = cards[0]?.getBoundingClientRect();
    if (!first?.width) return;
    const viewport = strip.getBoundingClientRect();
    const center = first.left + first.width * (.5 + (index - firstHour) / stride);
    if (center < viewport.left + 8 || center > viewport.right - 8) {
      const column = Math.max(0, (index - firstHour) / stride - Math.floor(viewport.width / first.width / 2));
      strip.scrollTo({ left: Math.floor(column) * first.width, behavior: "instant" });
      syncWindow();
    }
  }
  function paintPastCards() {
    for (const card of cards) {
      const hour = Number(card.dataset.hourIndex);
      if (hour >= Math.floor(timeline.nowHour) || card.matches('[aria-current="time"]')) continue;
      const readingAt = index => (index < 0 ? previousHours[index - offset] : timeline.hourly[index])?.[0];
      const later = hour + 1 < Math.floor(timeline.nowHour) ? readingAt(hour + 1) : null;
      const recent = Number.isFinite(later) ? hour + 1 : hour;
      const measurement = Number.isFinite(later) ? later : readingAt(hour);
      const local = (recent + 24) % 24;
      const clock = (local % 12 || 12) + (local < 12 ? " AM" : " PM");
      card.useStationReading?.({ temperature: measurement,
        label: Number.isFinite(measurement) ? "Station reading at " + clock : "No station reading" });
    }
  }
  function paint() {
    if (!region.isConnected || hourlyShown !== key || !panel.isConnected) return;
    const width = region.clientWidth;
    if (!width) return;
    lastWidth = width;
    const focused = region.contains(document.activeElement);
    const hour = graph?.dataset.activeHour;
    const locked = graph?.dataset.lockedHour !== undefined;
    const extended = { ...timeline, initialLoading: hourWindow.loading, nowHour: timeline.nowHour - offset, hoursStart: offset,
      hourly: [...previousHours, ...timeline.hourly, ...nextHours] };
    const reading = stationNow(day.date);
    const parts = inlineTodayWeatherChart(extended, { astronomy, solarDays, readingsLoading: loading, width,
      cardHour: hour => highlight(hour === null ? null : hour + offset), revealHour: hour => showHour(hour + offset),
      currentObservation: reading ? { ...reading, hour: reading.hour - offset } : null });
    graph = parts.find(part => part.classList.contains("weather-preview-chart"));
    region.replaceChildren(...parts);
    syncWindow();
    if (focused) graph?.focus({ preventScroll: true });
    if ((focused || locked) && hour !== undefined) graph?.activateHour?.(Number(hour), locked);
    else highlight(null);
  }
  function queueSync() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; syncWindow(); });
  }
  if (offset < 0) {
    const { previousDate } = hourWindow;
    const query = params({ ...sources.query(), periodDate: previousDate, periodHours: 1, observationsOnly: "1" });
    const previousClock = new Intl.DateTimeFormat("sv-SE", {
      timeZone: spot.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    void fetchData("homeForecastHistory?" + query, forecastRequest?.signal).then(reply => {
      if (!region.isConnected || hourlyShown !== key) return;
      const previous = new Map();
      for (const [index, anchor] of (reply.anchors ?? []).entries()) {
        const instant = Date.parse(anchor);
        if (!Number.isFinite(instant) || instant + 3_600_000 > Date.now()) continue;
        const local = previousClock.format(instant);
        const hour = Number(local.slice(11, 13));
        if (!local.startsWith(previousDate) || hour < 24 + offset || hour >= 24) continue;
        previous.set(hour, previous.has(hour) ? null : reply.actualHours?.[index] ?? null);
      }
      previousHours = Array.from({ length: -offset }, (_, i) => previous.get(24 + offset + i) ?? null);
      paintPastCards();
      paint();
    }).catch(() => {}); // A missing overnight station report must not block the forecast.
  }
  strip.addEventListener("scroll", queueSync, { passive: true });
  region.addEventListener("station-now", paint);
  const resize = new ResizeObserver(() => {
    if (!region.isConnected) return;
    if (lastWidth !== region.clientWidth) paint();
    else syncWindow();
  });
  resize.observe(region);
  resize.observe(strip);
  paintPastCards();
  paint();
  // The modal and inline charts share this observation request. Neither blocks the forecast.
  void detail.loadTimeline().then(result => { timeline = result; }, () => {
    // Keep forecast plots usable if the station read fails.
  }).finally(() => { loading = false; if (region.isConnected) paintPastCards(); paint(); });
  for (const [start, date] of [[0, day.date], [24, hourWindow.nextDate], ...(offset < 0 ? [[-24, hourWindow.previousDate]] : [])]) {
    void readDaySky(date).then(result => {
      if (!result || !region.isConnected) return;
      if (start === 0) astronomy = result;
      solarDays.set(start, result);
      paint();
    }, () => {
      // An unavailable sky calculation does not change the weather data.
    });
  }
  const release = releaseHourly;
  releaseHourly = () => {
    resize.disconnect();
    strip.removeEventListener("scroll", queueSync);
    if (frame) cancelAnimationFrame(frame);
    highlight(null);
    region.remove();
    release();
  };
}

function renderHourly(day, localToday) {
  const past = day.date < localToday;
  const choice = sources.query().observationSource ?? "auto";
  const key = spotKey(spot) + "/" + spot.timezone + "/" + choice + "/" + day.date;
  const isToday = day.date === localToday;
  const dateAt = offset => new Date(Date.parse(day.date + "T00:00:00Z") + offset * 86_400_000).toISOString().slice(0, 10);
  const localHour = isToday ? Number(new Intl.DateTimeFormat("en-GB", { timeZone: spot.timezone,
    hour: "2-digit", hourCycle: "h23" }).format(new Date())) : -1;
  const hourWindow = isToday ? {nowHour: localHour, firstHour: localHour < 2 ? -2 : 0,
    loading: weatherCard.hasAttribute("data-forecast-loading"), previousDate: dateAt(-1), nextDate: dateAt(1)} : undefined;
  const nextDay = hourWindow && forecast?.days?.find(item => item.date === hourWindow.nextDate);
  const draw = (samples) => {
    if (hourlyShown !== key) return;
    const strip = homeHourlyStrip(samples, {
      hourWindow,
      date: day.date,
      timezone: spot.timezone,
      current: day.date === localToday ? forecast?.current : null,
      past,
      stormTiming: day.stormTiming,
      detail: isToday ? model => model.date === day.date ? todayDetail(day, model)
        : { ...model, showHourly: model.date === nextDay?.date, hourly: model.date === nextDay?.date ? nextDay.hourly : undefined } : undefined,
      focusTime: calendarEvent?.date === day.date ? time => calendarForecastTime(calendarEvent, time) : undefined,
    });
    if (!strip) return;
    if (isToday) weatherCard.dataset.weatherClock = "";
    now.querySelector(":scope > svg")?.remove();
    releaseHourly();
    const { panel, release } = mountHourlyTrack(strip);
    releaseHourly = release;
    const previous = now.querySelector(".home-hourly-panel");
    if (previous) previous.replaceWith(panel);
    else now.append(panel);
    if (day.date === localToday) {
      renderInlineToday(day, key, panel, hourWindow, nextDay);
      applyStationNow(day.date);
    }
  };
  hourlyShown = key;
  if (hourlyRequest && hourlyRequest.key !== key) {
    hourlyRequest.controller.abort();
    hourlyRequest = null;
  }
  if (!past) {
    draw((forecast?.hours ?? []).filter(point =>
      point.time.startsWith(day.date + "T") || hourWindow && point.time.startsWith(hourWindow.nextDate + "T")));
    return;
  }
  const saved = pastHours.get(key);
  if (saved && Date.now() - saved.at < (saved.hours.length ? 15 * 60_000 : 60_000)) {
    draw(saved.hours);
    return;
  }
  if (!hourlyRequest) {
    const controller = new AbortController();
    const request = { key, controller };
    hourlyRequest = request;
    fetchData(
      "homeForecastHistory?" + params({ ...sources.query(), periodDate: day.date, periodHours: 1, observationsOnly: "1" }),
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted || hourlyShown !== key || data.date !== day.date) return;
        const hours = (data.actuals ?? []).map((point) => ({ ...point, time: point.date }));
        pastHours.set(key, { at: Date.now(), hours });
        if (pastHours.size > 30) pastHours.delete(pastHours.keys().next().value);
        draw(hours);
      })
      .catch(() => {}) // A station outage must not change the selected day or hide its daily summary.
      .finally(() => {
        if (hourlyRequest === request) hourlyRequest = null;
      });
  }
}

function stationNow(date) {
  const reading = recordedToday;
  const stamp = Date.parse(reading?.observedAt);
  const age = Date.now() - stamp;
  if (reading?.kind !== "station" || reading.date !== date || weatherDay !== date ||
      !Number.isFinite(reading.temperature) || !Number.isFinite(age) || age < 0 || age > 3 * 3_600_000) return;
  const local = new Intl.DateTimeFormat("en-GB", { timeZone: spot.timezone, hour: "2-digit",
    minute: "2-digit", hourCycle: "h23" }).format(stamp);
  const [hour, minute] = local.split(":").map(Number);
  return { ...reading, stamp, hour: hour + minute / 60 };
}

function applyStationNow(date) {
  const reading = stationNow(date);
  if (!reading) return;
  const { stamp } = reading;
  const value = temp(reading.temperature);
  const at = new Intl.DateTimeFormat("en-US", { timeZone: spot.timezone, hour: "numeric", minute: "2-digit" }).format(stamp);
  const label = "Station reading at " + at + (reading.source ? ", " + reading.source : "");
  const tile = now.querySelector('.home-hour[aria-current="time"]');
  tile?.useStationReading?.({ temperature: reading.temperature, source: reading.source,
    label: "Station reading at " + at, condition: reading.condition });
  const current = now.querySelector(".home-current-reading");
  const main = current?.querySelector("strong");
  if (main?.firstChild?.nodeType === Node.TEXT_NODE) {
    main.firstChild.textContent = value;
    main.title = label;
    main.setAttribute("aria-label", value + ", " + label);
    current.querySelector(".home-current-feels")?.remove();
  }
  now.querySelector(".home-today-graphs")?.dispatchEvent(new Event("station-now"));
}

function renderSelectedDay(day, localToday) {
  if (shown?.day === day && shown?.forecast === forecast && shown?.error === forecastError) return;
  shown = { day, forecast, error: forecastError };
  weatherCard.toggleAttribute("data-forecast-loading", day.kind === "loading" && !forecast && !forecastError);
  const cold = weatherCard.hasAttribute("data-forecast-loading");
  if (cold) delete weatherCard.dataset.weatherClock;
  const isToday = day.date === localToday;
  const inPast = day.date < localToday;
  const current = isToday && !forecast?.stale ? forecast?.current : null;
  const model = current?.condition ? current : day;
  const label = dateText(day.date, { weekday: "short", month: "short", day: "numeric" });
  const weather = forecastPrecipitation(model);
  const condition = weather.rain && weather.snow && !weather.thunder && !weather.ice ? "Rain & snow" : weatherIconLabels[weather.condition];
  const high = Number.isFinite(day.high);
  const low = Number.isFinite(day.low);
  const currentTemp = Number.isFinite(current?.temperature);
  const facts = [];
  const copy = make("div", null, "home-current-summary");
  const headline = make("div", null, "home-selected-values");
  if (currentTemp || high || low) {
    const degrees = make("strong", temp(currentTemp ? current.temperature : high ? day.high : day.low));
    degrees.append(make("span", weatherTemperatureSuffix(), "home-temperature-unit"));
    if (currentTemp) {
      headline.classList.add("home-selected-values--current");
      const reading = make("div", null, "home-current-reading");
      reading.append(degrees);
      if (Number.isFinite(current.apparentTemperature)) {
        reading.append(make("span", "Feels like " + temp(current.apparentTemperature), "home-current-feels"));
      }
      headline.append(reading);
      if (high || low) {
        const extremes = make("div", null, "home-current-extremes");
        for (const [available, name, abbreviation, value] of [[high, "High", "HI", day.high], [low, "Low", "LO", day.low]]) {
          if (!available) continue;
          const stat = make("div", null, "home-current-extreme home-current-extreme--" + name.toLowerCase());
          const label = make("span", abbreviation, "home-current-extreme-label");
          label.setAttribute("aria-hidden", "true");
          const fullLabel = make("span", name + " ", "home-weather-status");
          stat.append(fullLabel, make("span", temp(value), "home-current-extreme-value"), label);
          extremes.append(stat);
        }
        headline.append(extremes);
      }
    } else {
      headline.append(degrees);
      if (high && low) headline.append(make("span", temp(day.low), "home-selected-low"));
      else facts.push(high ? "High" : "Low");
    }
  }
  const wind = current?.windKmh ?? day.recap?.windKmh;
  if (Number.isFinite(wind)) facts.push("Wind " + Math.round(wind / 1.609344) + " mph");
  if (day.kind === "estimate") facts.push("Historical estimate");
  const hasWeather = currentTemp || high || low || Boolean(condition);
  if (!hasWeather) {
    facts.push(
      inPast
        ? day.kind === "loading"
          ? "Checking past weather…"
          : "No reading available"
        : (forecastError ?? (forecast ? "No forecast available" : "Checking the forecast…")),
    );
  }
  const detail = make("small", null, "home-weather-facts");
  facts.forEach((fact, i) => {
    if (i) detail.append(document.createTextNode(" · "));
    detail.append(make("span", fact, hasWeather ? "home-weather-fact" : undefined));
  });
  if (!inPast && forecast?.stale) {
    const value = forecast.retrievedAt ? new Date(forecast.retrievedAt).toLocaleString() : "";
    const saved = make("span", (facts.length ? " · " : "") + "Saved forecast");
    if (value) { saved.title = "Retrieved " + value; saved.setAttribute("aria-label", "Saved forecast, retrieved " + value); }
    detail.append(saved);
  }
  const amounts = currentTemp ? null : weatherAmountMark(day);
  if (amounts) {
    amounts.removeAttribute("aria-hidden");
    amounts.setAttribute("aria-label", weatherAmountDetails(day).join(", "));
    detail.append(amounts);
  }
  const conditionLine = make("p", condition ?? label, "home-condition");
  if (cold) {
    headline.replaceChildren(make("i", "", "home-loading-temperature"));
    conditionLine.replaceChildren(make("i", "", "home-loading-condition"));
    detail.replaceChildren(make("i", "", "home-loading-facts"));
    copy.classList.add("home-loading-summary");
    copy.setAttribute("aria-hidden", "true");
  }
  if (condition && currentTemp) {
    conditionLine.classList.add("home-condition--current");
    conditionLine.prepend(make("span", label, "home-condition-date"));
  } else if (condition) conditionLine.prepend(make("span", label + " · ", "home-condition-date"));
  copy.append(headline, conditionLine, detail);
  releaseHourly();
  now.replaceChildren(copy);
  if (!hasWeather && !inPast && forecastError) now.append(button("Retry", () => void loadForecast({ keepDay: true })));
  renderHourly(day, localToday);
  if (!askShowingDetail) setCardSky(model, weather);
  sizeHeaderArt();
}

function setCardSky(model = {}, weather = forecastPrecipitation(model)) {
  const code = weather.condition;
  const night = model.daylight === "night";
  weatherCard.dataset.sky = weather.thunder ? "storm"
    : weather.snow || weather.ice ? "snow"
    : weather.rain ? "wet"
    : model.denseFog || /fog|mist/i.test(code) ? "fog"
    : /overcast/i.test(code) ? "overcast"
    : /cloud/i.test(code) ? "cloud"
    : /clear|sunny/i.test(code) ? (night ? "night" : "sun")
    : "unknown";
  weatherCard.toggleAttribute("data-sky-rain", weather.rain);
  weatherCard.toggleAttribute("data-sky-flakes", weather.snow || weather.ice);
  weatherCard.toggleAttribute("data-sky-night", night);
}

function withForecastContext(days, air, marine) {
  return days.map((day) => {
    const airHours = air?.dates?.[day.date];
    const waterHours = marine?.dates?.[day.date];
    const aqi = Math.max(-1, ...(airHours ?? []).flatMap((row) => Number.isFinite(row[0]) ? [row[0]] : []));
    const water = (waterHours ?? []).flatMap((row) => Number.isFinite(row[1]) ? [row[1]] : []);
    const waves = (waterHours ?? []).flatMap((row) => Number.isFinite(row[2]) ? [row[2]] : []);
    const showAir = relevantAirQuality(aqi);
    if (!showAir && !water.length && !waves.length) return day;
    const hourly = Array.from({ length: 24 }, (_, i) => {
      const values = [...(day.hourly?.[i] ?? [null, null, null, null])];
      if (showAir) values[5] = airHours?.[i]?.[0] ?? null;
      if (water.length || waves.length) {
        values[6] = waterHours?.[i]?.[1] ?? null;
        values[7] = waterHours?.[i]?.[2] ?? null;
      }
      return values;
    });
    return { ...day, hourly, airQualityIndex: showAir ? aqi : undefined,
      waterTemperatureC: water.length ? water.reduce((sum, value) => sum + value, 0) / water.length : undefined,
      waveHeightM: waves.length ? Math.max(...waves) : undefined,
      airSource: showAir ? air.source : undefined, marineSource: water.length || waves.length ? marine.source : undefined };
  });
}

async function loadForecast({ keepDay = false, replaceSource = false } = {}) {
  if (!spot) return;
  forecastRequest?.abort();
  const req = new AbortController();
  forecastRequest = req;
  const here = spot, choice = sources.query();
  const terrainKey = spotKey(here) + "/" + here.timezone;
  const canLookUp = here.terrainLookup && here.elevation === undefined;
  const memo = canLookUp ? terrainCache.get(terrainKey) : null;
  if (memo?.data) groundTerrain = memo.data;
  appliedElevation = memo?.data?.elevationM ?? appliedElevation;
  forecast = forecastError = null;
  // Start the live request before the carousel starts astronomy/history work.
  const requestedElevation = effectiveElevation(here);
  const withHeight = elevation => fetchData("homeForecast?" + params({
    ...choice, ...(Number.isFinite(elevation) ? { elevation } : {}),
  }), req.signal, undefined, "high");
  const firstForecast = withHeight(requestedElevation);
  places.syncTerrain();
  outlookHours = new Map();
  recordedToday = undefined;
  $("home-week").hidden = false;
  if (replaceSource) carousel.invalidateForecast();
  else if (keepDay) carousel.refresh();
  else {
    const localToday = today();
    if (openingLink) {
      openingLink.day = resolveWeatherDate(openingLink.input, localToday);
      if (chosenWeatherCell) chosenWeatherCell.day = openingLink.day;
      if (!openingLink.day) {
        openingLink = null;
        chosenWeatherCell = null;
      }
    }
    carousel.reset(localToday);
    if (openingLink?.day && openingLink.day <= localToday) carousel.restoreDate(openingLink.day, openingLink.from);
  }
  const using = () => spot === here && forecastRequest === req && !req.signal.aborted;
  const lookup = canLookUp && (!memo || Date.now() - memo.at > (memo.data ? 24 * 60 * 60_000 : 10 * 60_000))
    ? fetchData("pinTerrain?" + new URLSearchParams({
        latitude: here.latitude, longitude: here.longitude, timezone: here.timezone, scope: "selected-us-pin",
      }), req.signal).then(data => Number.isFinite(data?.elevationM) && data.source === "USGS 3DEP" ? data : null).catch(() => null)
    : Promise.resolve(memo?.data ?? null);
  let air, marine;
  function apply(data) {
    forecast = data;
    places.syncTerrain();
    outlookHours = new Map();
    for (const reading of data.hours ?? []) {
      const date = reading.time?.slice(0, 10);
      if (!date) continue;
      if (!outlookHours.has(date)) outlookHours.set(date, []);
      outlookHours.get(date).push(reading);
    }
    carousel.forecast(air || marine ? withForecastContext(data.days, air, marine) : data.days, data.source);
  }
  try {
    const localToday = today();
    const cacheKey = elevation => homeForecastKey(here, choice.forecastSource, elevation);
    const started = Date.now();
    const answer = await raceHomeForecast({
      today: localToday, using, apply,
      read: () => readHomeForecastCache(cacheKey(requestedElevation), localToday),
      refresh: () => firstForecast.catch(error => {
        if (!using() || !Number.isFinite(appliedElevation) || here.elevation !== undefined) throw error;
        appliedElevation = undefined;
        return withHeight(undefined);
      }),
      save: data => saveHomeForecastCache(cacheKey(effectiveElevation(here)), localToday, data, started),
    });
    if (!using()) return;
    // Independent background archive work must not compete with the first forecast.
    const warm = () => { if (using()) warmViewedHistory(here); };
    if (typeof requestIdleCallback === "function") requestIdleCallback(warm, { timeout: 1800 });
    else setTimeout(warm, 400);
    // The ordinary forecast and station data need not wait for the terrain service.
    for (const kind of ["air", "marine", "observations"]) {
      void fetchData("homeForecastContext?" + params({ kind }), req.signal).then(context => {
        if (!using() || !forecast) return;
        if (kind === "observations") {
          recordedToday = context.observation;
          if (recordedToday) {
            applyStationNow(recordedToday.date);
            carousel.refresh();
          }
          return;
        }
        if (!Object.keys(context.dates ?? {}).length) return;
        if (kind === "air") air = context; else marine = context;
        carousel.forecast(withForecastContext(forecast.days, air, marine), forecast.source);
      }).catch(() => {});
    }
    if (canLookUp) void lookup.then(async terrain => {
      if (!using()) return;
      terrainCache.set(terrainKey, { at: Date.now(), data: terrain });
      if (terrainCache.size > 24) terrainCache.delete(terrainCache.keys().next().value);
      if (!terrain) return;
      groundTerrain = terrain;
      places.syncTerrain();
      if (appliedElevation === terrain.elevationM ||
        Number.isFinite(answer.terrainElevationM) && Math.abs(answer.terrainElevationM - terrain.elevationM) < 2) return;
      try {
        const adjusted = await withHeight(terrain.elevationM);
        if (!using() || adjusted?.stale && !forecast?.stale || !adjusted?.days?.length) return;
        // Switch archive and storm-watch identity only after the adjusted run succeeds.
        appliedElevation = terrain.elevationM;
        apply(adjusted);
        void saveHomeForecastCache(cacheKey(terrain.elevationM), localToday, adjusted).catch(() => {});
        stormWatch.placeChanged();
      } catch { /* Keep the already visible forecast if adjustment is unavailable. */ }
    });
  } catch (error) {
    if (!using()) return;
    forecastError = error instanceof Error ? error.message : "Forecast unavailable.";
    carousel.refresh();
  } finally {
    if (using() && openingLink) {
      const link = openingLink;
      if (link.day && !carousel.restoreDate(link.day, link.from)) {
        unavailableLinkedDate = link.day;
        const label = dateText(link.day, { month: "short", day: "numeric", year: "numeric" });
        const note = $("home-link-date-note");
        note.textContent = "No weather data available for " + label + ".";
        note.hidden = false;
      }
      openingLink = null;
      queueWeatherLink();
    }
  }
}

const personalHome = mountPersonalHome({
  root: $("personal-home"),
  fetchData,
  locate: () => spot,
  ask: (text) => {
    const layer = homeTimelineLayer(text);
    if (layer) timeline.open(layer);
    else void homeAsk.ask(text);
  },
  prefill: (text) => homeAsk.prefill(text),
  status: (message) => {
    status.textContent = message;
  },
});
const places = mountHomePlaces({
  dialog: placeDialog,
  current: () => spot,
  forecastTerrain: () => forecast?.terrainElevationM,
  groundTerrain: () => groundTerrain,
  favorites: () => state.places,
  onUse: (place) => {
    localLocation.cancel();
    forgetLinkedPlace();
    document.body.classList.remove("home-link-place-pending");
    if (!spot) startWeather({ ...place, terrainLookup: true }, { remember: true });
    else select({ ...place, terrainLookup: true }, state.places.some((item) => spotKey(item) === spotKey(place)));
  },
  onSave: (place, replacing) => {
    const previous = state.places;
    const selected = state.selected;
    const index = replacing ? previous.findIndex((item) => spotKey(item) === spotKey(replacing)) : -1;
    if (previous.some((item, i) => i !== index && spotKey(item) === spotKey(place))) return "This place is already saved.";
    if (index < 0 && previous.length >= 20) return "Remove a place before saving another.";
    state.places = index < 0 ? [...previous, place] : previous.map((item, i) => (i === index ? place : item));
    if (replacing && selected && spotKey(replacing) === spotKey(selected)) state.selected = place;
    if (persist()) return null;
    state.places = previous;
    state.selected = selected;
    return "This browser blocked saving changes.";
  },
  onRemove: (place) => {
    const previous = state.places;
    const selected = state.selected;
    state.places = previous.filter((item) => spotKey(item) !== spotKey(place));
    if (selected && spotKey(selected) === spotKey(place)) state.selected = null;
    if (persist()) return null;
    state.places = previous;
    state.selected = selected;
    return "This browser blocked saving changes.";
  },
});
function paintUnlocated(message) {
  if(spot || incomingPin) return;
  document.body.classList.add("home-no-place");
  weatherCard.removeAttribute("data-forecast-loading");
  const note=make("p",message || "Find the weather near you, or choose a city.");
  const actions=make("div",null,"home-location-recovery");
  actions.append(button("Use my location",()=>void localLocation.locate()),button("Choose a city",()=>places.open()));
  now.replaceChildren(note,actions);
}
function labelDetectedPlace(nearby, { remember = true } = {}) {
  const active = spot;
  if (active?.name !== "Near me") return;
  void detectedWeatherName(active, nearby).then(name => {
    if (!name || active !== spot) return; // Do not rename a city chosen while the lookup ran.
    active.name = name;
    active.detected = true;
    $("home-place").textContent = name;
    if (remember) rememberNearbyWeatherPlace(active);
    places.locationChanged(active);
  });
}
function paintLocatingClock() {
  const time = new Date(), hours = document.querySelector(".home-skeleton-hours"), dates = document.querySelector(".home-skeleton-dates");
  if (!hours || !dates) return;
  const columns = (element) => Number.parseInt(getComputedStyle(element).getPropertyValue("--skeleton-columns"), 10) || (innerWidth < 390 ? 7 : 8);
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
  const monthDay = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  hours.replaceChildren(...Array.from({ length: columns(hours) }, (_, i) =>
    make("span", i === 1 ? "Now" : homeHourlyBlockLabel(time.getHours() - 2 + i * 2))
  ));
  dates.replaceChildren(...Array.from({ length: columns(dates) }, (_, i) => {
    const date = new Date(time); date.setDate(time.getDate() + i - 1);
    const cell = make("span");
    cell.append(make("b", weekday.format(date)), make("small", monthDay.format(date)));
    if (i === 1) cell.classList.add("home-skeleton-today");
    return cell;
  }));
}
let locatingWeather = false;
const localLocation = bindWeatherLocation({
  allowAuto: !incomingPin && !linkedCoast && !explicitCoordinates && !spot,
  retryPromptOnOpen: true,
  useDeviceTimezone: true,
  suppressGrantedAuto: Boolean(spot),
  button: $("home-near"),
  onSelect: (next, nearby, details) => {
    if (weatherLocationPrefix !== "/here") forgetLinkedPlace();
    if (linkedInput && !manualWeatherChoice && !urlTouchedByAsk)
      openingLink = { input: linkedInput, day: null, from: dateKey(initialValue("from")) };
    if (!spot) {
      if (placeDialog.open) placeDialog.close();
      startWeather({ ...next, terrainLookup: true }, { remember: !details?.provisionalTimezone });
    } else {
      select({ ...next, terrainLookup: true }, false, !details?.provisionalTimezone);
      places.locationChanged(next);
      if (startingAskCard && !urlTouchedByAsk) openLinkedAskCard();
    }
    labelDetectedPlace(nearby, { remember: !details?.provisionalTimezone });
  },
  onStatus: (message, { pending = false } = {}) => {
    locatingWeather = pending;
    if (!spot && !incomingPin && pending && !placeDialog.open) {
      // Keep the full-size loading card and the existing header while the
      // browser permission/GPS/time-zone request is unresolved.
      document.body.classList.remove("home-no-place");
      weatherCard.setAttribute("data-forecast-loading", "");
      paintLocatingClock();
      status.textContent = "";
      return;
    }
    (placeDialog.open ? placeStatus : status).textContent = message;
    if (!placeDialog.open && !pending && !spot) paintUnlocated(message);
  },
});

const runWeatherSearch = mountHomeWeatherSearch({
  panel: $("home-weather-search"), path: relativePath, fetchData, today,
  address: tail => weatherAddressPath(tail), nameToSource: forecastSourceOf,
  place: () => spot, query: () => sources.query(), elevation: forecastElevationParams, focusWeatherWeek,
});
const askResult = $("home-ask-result");
const askBack = $("home-ask-return");
const surfButton = $("home-surf-open");
const surfGrid = mountSurfGrid($("home-surf-grid"), (signal, place, nearest, details) => {
  const {latitude,longitude,timezone}=place;
  return fetchData("homeSurfForecast?" + new URLSearchParams({latitude,longitude,timezone,details:details?"1":"0",
    ...(nearest ? {nearest:"1"} : {})}),signal);
});
function openSurfGrid(date, fallback, nearest=false) {
  coach.close();
  weatherCard.setAttribute("data-surf","");
  surfButton.setAttribute("aria-pressed","true");
  surfGrid.open(date,fallback,nearest,spot);
  sizeHeaderArt();
}
function closeSurfGrid() {
  if (!weatherCard.hasAttribute("data-surf")) return;
  weatherCard.removeAttribute("data-surf");
  surfButton.setAttribute("aria-pressed","false");
  surfGrid.close();
}
surfButton.addEventListener("click", () => {
  if(!spot) return;
  if(weatherCard.hasAttribute("data-surf")) {
    if(askShowingDetail) homeAsk.dismiss();
    else { closeSurfGrid();sizeHeaderArt(); }
    return;
  }
  closeUpcomingGrid();
  closeCalendarForecast(false);
  clearAskView();
  timeline.close();
  openSurfGrid(shown?.day?.date,null,true);
});
const searchPanel = $("home-weather-search");
const askAnnotations = createAskAnnotations();
const askDomTools = createAskDomTools();
let activeAskAnnotations = [];
const weatherUi = {
  script: (code,signal)=>askDomTools.run(code,signal),
  comparisonCard: question=>revisionCard.comparisonCard(question),
  hasChart: ()=>[...searchPanel.querySelectorAll(".weather-ask-chart")].some(chart=>chart.getClientRects().length>0),
  clearScripts: ()=>askDomTools.clear(),
  inspect: options => inspectAskWeatherUi(options),
  restore(items) {
    activeAskAnnotations=normalizeAskAnnotations(items);
    askAnnotations.show(activeAskAnnotations);
  },
  apply(raw) {
    const [annotation] = normalizeAskAnnotations([raw]);
    const target = annotation && findAskAnnotationTarget(document,annotation);
    if (!target || target.tabIndex < 0 && annotation.target === "cell") return false;
    activeAskAnnotations = normalizeAskAnnotations([...activeAskAnnotations.slice(-5),annotation]);
    askAnnotations.show(activeAskAnnotations);
    return Boolean(target.querySelector(":scope > .ask-annotation--"+annotation.effect)?.getClientRects().length);
  },
};
function clearAskAnnotations() {
  activeAskAnnotations = [];
  askAnnotations.clear();
}
function rememberResearchFace(open) {
  const url=new URL(location.href);
  if (open) {
    url.pathname=weatherAddressPath("/");
    for (const key of viewKeys) url.searchParams.delete(key);
    url.searchParams.set("research",typeof open==="string" && /^[a-z0-9-]{1,80}$/i.test(open) ? open : "1");
  } else url.searchParams.delete("research");
  if(url.href!==location.href) try { history.replaceState(history.state,"",url); } catch { /* Still visible in this tab. */ }
}
function clearAskView() {
  closeSurfGrid();
  clearAskAnnotations();
  if (weatherCard.dataset.askFace === "research") rememberResearchFace(false);
  askShowingSearch = askShowingDetail = false;
  if(weatherCard.dataset.askRegion) {
    delete weatherCard.dataset.askRegion;
    $("home-place").textContent=spot?.name ?? "Choose location";
  }
  weatherCard.removeAttribute("data-ask-face");
  revisionCard.focusMatch(null);
  weatherCard.style.removeProperty("--ask-card-min-height");
  askResult.hidden = true;
  askBack.hidden = true;
  if (!weatherSearchOpen) searchPanel.hidden = true;
  if (shown?.day) {
    const current = shown.day.date === today() && !forecast?.stale ? forecast?.current : null;
    setCardSky(current?.condition ? current : shown.day);
  }
  sizeHeaderArt();
}
function writeAskAddress(card) {
  const forecastSource = sources.query().forecastSource;
  const model = forecastSlugOf(forecastSource);
  const path = formatAskCardPath(card, model);
  if (!path) return;
  const url = new URL(location.href);
  const region=card.view==="marine" && marineRegion(card.location);
  url.pathname = weatherAddressPath(path,region ? "/in/"+region.id : weatherLocationPrefix);
  for (const key of viewKeys) url.searchParams.delete(key);
  for (const key of [...url.searchParams.keys()]) {
    if (!(region ? ["chat"] : ["latitude", "longitude", "timezone", "name", "elevation", "chat"]).includes(key)) url.searchParams.delete(key);
  }
  url.hash = "";
  if (url.href !== location.href) {
    try { history.replaceState(history.state, "", url); } catch { /* The card still works if URL writes are throttled. */ }
  }
}
function focusWeatherWeek(date, anchor) {
  const span = (Date.parse(date) - Date.parse(anchor))/86_400_000;
  const visibleAnchor = span>=7 ? resolveWeatherDate("-3d",date) : anchor;
  if(!carousel.restoreDate(date,visibleAnchor)) return false;
  weatherCard.dataset.askFace="match";
  revisionCard.focusMatch(null);
  revisionCard.showDailyHistory();
  carousel.refresh();
  return true;
}
async function showAskCard(card, signal, snapshot, replayPlace, { preserveChatBinding = true, revealLinkedSearch = false } = {}) {
  if (!knotPanel.hidden) await setKnotFace(false,null,true);
  signal.throwIfAborted();
  const coast=card.view==="marine" && marineRegion(card.location);
  if (!spot && !coast && !card.location && !replayPlace?.place) throw new Error("Choose a location first.");
  closeUpcomingGrid();
  closeCalendarForecast(false);
  if (!knotPanel.hidden || weatherSearchOpen) throw new Error("Open the weather grid first.");
  const where = coast ? null : askLocationPrefix(card.location);
  let resolvedLocation;
  const savedPlace = validWeatherPlace(replayPlace?.place);
  if (savedPlace && !coast) {
    const same = spot && savedPlace.latitude === spot.latitude && savedPlace.longitude === spot.longitude &&
      savedPlace.timezone === spot.timezone && savedPlace.elevation === spot.elevation &&
      savedPlace.terrainLookup === spot.terrainLookup && savedPlace.name === spot.name && savedPlace.region === spot.region;
    // Saved coordinates, not the currently displayed place or a fresh name lookup, own this result.
    const savedPrefix = parseWeatherLocationPath(replayPlace.prefix ?? "/here");
    weatherLocationPrefix = !savedPrefix.invalid && savedPrefix.path === "/" ? savedPrefix.prefix : "/here";
    if (!same) select(savedPlace, false, false, true, true);
    if (weatherLocationPrefix === "/here") rememberWeatherPlace(savedPlace);
    homeAsk.rebindPlace(chatPlaceKey(spotKey(spot) + "/" + spot.timezone));
  } else if (where && where !== weatherLocationPrefix) {
    const pin = parseWeatherLocationPath(where);
    const read = (endpoint, values, abort) => fetchData(endpoint + "?" + new URLSearchParams(values), abort);
    let matches;
    try {
      const abort=AbortSignal.any([signal,AbortSignal.timeout(6500)]);
      const dateForPlace=place=>card.locationDate ? resolveWeatherDate(card.locationDate,
        new Intl.DateTimeFormat("sv-SE",{timeZone:place.timezone,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())) : card.date;
      matches=await (card.view==="marine" ? resolveMarineLinkPlace(pin,read,abort,dateForPlace) : resolveLinkPlace(pin,read,abort));
    }
    catch {
      signal.throwIfAborted();
      throw new Error("I couldn’t resolve " + card.location + ". I didn’t search Near me instead.");
    }
    signal.throwIfAborted();
    if (matches.length !== 1) {
      if (!matches.length) throw new Error("I couldn’t find " + card.location + ". I didn’t search Near me instead.");
      const choices=[...new Set(matches.slice(0,4).map(resolvedPlaceLabel))].filter(label=>label.length<=64);
      const error=new Error("I found several places named " + card.location + ", so I haven’t run the weather search.");
      error.askClarification={reason:"place",question:"Which place did you mean?",choices:choices.length>1 ? choices : []};
      const {clarification: _clarification,...retryCard}=card;
      error.askClarificationRetry=retryCard;
      throw error;
    }
    resolvedLocation = resolvedPlaceLabel(matches[0]);
    const qualified = pin.names?.length === 1 ? askLocationPrefix(resolvedLocation) : null;
    weatherLocationPrefix = qualified ?? where;
    if (qualified) card = { ...card, location:resolvedLocation };
    select(matches[0], false, false, true, true);
    const nextChatPlace = chatPlaceKey(spotKey(spot) + "/" + spot.timezone);
    if (preserveChatBinding) homeAsk.rebindPlace(nextChatPlace);
    else homeAsk.placeChanged(nextChatPlace);
    snapshot = null;
  }
  if (where && !resolvedLocation) resolvedLocation = resolvedPlaceLabel(spot);
  if (card.location && card.view === "search" && card.path === "/last-snow")
    card = { ...card, path:"/snow/gt/0/in/past" };
  const localToday = coast ? coastToday(coast) : today();
  if (card.locationDate) {
    const {locationDate,...absolute} = card;
    card = !savedPlace && card.date ? { ...absolute, date:resolveWeatherDate(locationDate, localToday) } : absolute;
  }
  const resultPlace = { place:validWeatherPlace(spot), prefix:weatherLocationPrefix };
  if (card.view!=="sky" && card.date && outsideAskForecast(card.date, localToday)) throw new Error("That date is beyond the forecast window.");
  const result = snapshot ?? await readAskView(card, {
    fetchData, today: localToday, forecast, readSky: readDaySky,
    params: extra => params({ ...sources.query(), ...forecastElevationParams(spot), ...extra }),
  }, signal);
  signal.throwIfAborted();
  const view = result.card;
  if (view.view === "search") {
    const minHeight = Math.ceil(weatherCard.getBoundingClientRect().height);
    const path = "/" + formatAskCardPath(view, forecastSlugOf(sources.query().forecastSource));
    // A fresh search can build its answer offscreen without replacing the visible forecast.
    const deferReveal = searchPanel.hidden && !revealLinkedSearch;
    const reveal = () => {
      clearAskView();
      weatherCard.style.setProperty("--ask-card-min-height", minHeight + "px");
      askShowingSearch = true;
      weatherCard.dataset.askFace = view.path === "/last-snow" ? "snow" : "search";
      askBack.hidden = false;
      writeAskAddress(view);
      homeScroll.scrollTop = 0;
    };
    if (!deferReveal) reveal();
    const answer = await runWeatherSearch(path, signal, { reveal: !deferReveal });
    signal.throwIfAborted();
    if (deferReveal) {
      reveal();
      searchPanel.hidden = false;
    }
    if (answer?.date && (answer.annual || answer.spell || answer.spellFallback)) focusWeatherWeek(answer.date,answer.anchor);
    else if (answer?.date) {
      if (answer.match) {
        weatherCard.dataset.askFace = "match";
        revisionCard.showDailyHistory();
        revisionCard.focusMatch(answer.match);
      }
      const anchor = resolveWeatherDate("-3d", answer.date);
      if (carousel.restoreDate(answer.date, anchor)) carousel.refresh();
      if (answer.day?.condition) setCardSky(answer.day);
    }
    return { ...result, replayPlace:resultPlace, answer, card: { ...view, path }, ...(resolvedLocation ? { resolvedLocation } : {}) };
  }
  if (["history", "years", "forecast"].includes(view.view)) {
    clearAskView();
    explicitForecastHistory = view.view === "history";
    if (view.view === "forecast") {
      revisionCard.showDailyHistory();
      if (view.returnHome) { carousel.restoreDate(localToday,resolveWeatherDate("-3d",localToday)); carousel.refresh(); }
    } else {
      const sameComparison=view.view==="years" && view.years && revisionCard.view().view==="years" &&
        weatherDay===view.date && !view.from && !savedPlace && !resolvedLocation;
      if(!sameComparison){
        const anchor = view.from ?? resolveWeatherDate("-2d", view.date);
        if (!carousel.restoreDate(view.date, anchor)) throw new Error("That day isn’t in the weather grid.");
        revisionCard.showDailyHistory();
        if (view.view==="years")revisionCard.toggleYears(true);
        carousel.refresh();
      }
      if(view.view==="years" && view.years)revisionCard.setYears(view.years);
    }
    recordWeatherView();
  } else {
    clearAskView();
    askShowingDetail = true;
    const surrounding = !coast && view.view !== "marine" && view.date && carousel.restoreDate(view.date, resolveWeatherDate("-3d", view.date));
    weatherCard.dataset.askFace = surrounding ? "dated-detail" : "detail";
    if(coast) {
      weatherCard.dataset.askRegion=coast.id;
      $("home-place").textContent=coast.name;
    }
    if (surrounding) {
      revisionCard.showDailyHistory();
      carousel.refresh();
    }
    writeAskAddress(view);
    paintAskDay(askResult,result,event=>{
      const {clarification: _clarification,...next}=view;
      void homeAsk.openLink({...next,event});
    });
    if (result.model?.day?.condition) setCardSky(result.model.day);
    askResult.hidden = false;
    if(view.view === "marine" && !coast && spot) {
      askResult.hidden = true;
      const fact=result.model?.marineFact;
      const heights=fact?.waves?.filter(Number.isFinite);
      openSurfGrid(view.date, heights?.length ? {
        kind:"offshore-model",source:fact.source,days:[{date:view.date,waveHeightM:Math.max(...heights)}],
      } : null);
    }
    sizeHeaderArt();
    askBack.hidden = false;
  }
  homeScroll.scrollTop = 0;
  return { ...result, replayPlace:resultPlace, ...(resolvedLocation ? { resolvedLocation } : {}) };
}
async function researchScope(name, signal) {
  let place = spot;
  let prefix = weatherLocationPrefix || "/here";
  if (name) {
    const pin = askLocationPrefix(name);
    if (!pin) throw new Error("Choose a place before starting this research.");
    const matches = await resolveLinkPlace(parseWeatherLocationPath(pin),
      (endpoint, values, abort)=>fetchData(endpoint+"?"+new URLSearchParams(values),abort),
      AbortSignal.any([signal,AbortSignal.timeout(6500)]));
    if (matches.length!==1) {
      if (!matches.length) throw new Error("Couldn’t find " + name + ".");
      const choices=[...new Set(matches.slice(0,4).map(resolvedPlaceLabel))].filter(label=>label.length<=64);
      const error=new Error("I found several places named " + name + ", so I haven’t run the weather search.");
      error.askClarification={reason:"place",question:"Which place did you mean?",choices:choices.length>1 ? choices : []};
      throw error;
    }
    place=matches[0];
    prefix=askLocationPrefix(resolvedPlaceLabel(place)) ?? pin;
  }
  if (!place) throw new Error("Choose a location before starting research.");
  const { latitude, longitude, timezone }=place;
  const localToday=new Intl.DateTimeFormat("sv-SE",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  return { prefix,label:resolvedPlaceLabel(place),today:localToday,
    read:(endpoint,values,abort)=>fetchData(endpoint+"?"+new URLSearchParams({ ...(endpoint==="homeForecast" ? {...sources.query(),...forecastElevationParams(place)} : {}),...values,latitude,longitude,timezone }),abort) };
}

function showResearchPresentation(result,onOpen) {
  if (!spot || !(result?.tiles?.length || result?.charts?.length || result?.detail) || !knotPanel.hidden || weatherSearchOpen) return;
  const minHeight = Math.ceil(weatherCard.getBoundingClientRect().height);
  clearAskView();
  weatherCard.style.setProperty("--ask-card-min-height",minHeight+"px");
  askShowingSearch = true;
  weatherCard.dataset.askFace = "research";
  rememberResearchFace(result.id || true);
  askBack.hidden = false;
  runWeatherSearch.showResearch(result,onOpen);
  homeScroll.scrollTop=0;
}
/** Same state transitions and controls used by the weather toolbar. */
async function performAskAppAction(id,{signal,leaveChat}) {
  signal.throwIfAborted();
  if(id==="dark")return "This screen is already in dark mode.";
  if(id==="light")return "This screen doesn’t have a light theme.";
  if(id==="knots"){
    leaveChat();
    await setKnotFace(true,null,true);
    return knotPanel.hidden ? "Couldn’t open Knots." : "Knots is open.";
  }
  if(id==="home"){
    leaveChat();
    if(!spot)return "Choose a location first.";
    await showAskCard({view:"forecast",returnHome:true},signal);
    return "Today’s weather is open.";
  }
  if(id==="places"){
    leaveChat();
    $("home-places-open").click();
    return placeDialog.open ? "Location picker is open." : "Couldn’t open the location picker.";
  }
  if(id==="options"){
    leaveChat();
    openForecastOptions(true,true);
    return forecastOptions.hidden ? "Couldn’t open forecast options." : "Forecast options are open.";
  }
  if(id==="guide"){
    leaveChat();
    if(!knotPanel.hidden)await setKnotFace(false,null,true);
    signal.throwIfAborted();
    if(coachButton.getAttribute("aria-expanded")!=="true")coachButton.click();
    return coachButton.getAttribute("aria-expanded")==="true" ? "Grid walkthrough is open." : "Couldn’t open the grid walkthrough.";
  }
  if(id==="calendar" || id==="surf"){
    if(!spot)return "Choose a location first.";
    leaveChat();
    if(!knotPanel.hidden)await setKnotFace(false,null,true);
    signal.throwIfAborted();
    const control=id==="calendar" ? $("home-calendar-open") : surfButton;
    const attribute=id==="calendar" ? "aria-expanded" : "aria-pressed";
    if(control.getAttribute(attribute)!=="true")control.click();
    return control.getAttribute(attribute)==="true" ? (id==="calendar" ? "Upcoming events are open." : "Surf is open.") :
      (id==="calendar" ? "Couldn’t open upcoming events." : "Couldn’t open Surf.");
  }
  if(id==="celsius" || id==="fahrenheit"){
    const unit=id==="celsius" ? "c" : "f", label=id==="celsius" ? "Celsius" : "Fahrenheit";
    const control=[...forecastOptions.querySelectorAll("[data-temperature-unit]")].find(button=>button.dataset.temperatureUnit===unit);
    if(!control)return "Temperature units are unavailable.";
    if(readWeatherUnits().temperature!==unit)control.click();
    return readWeatherUnits().temperature===unit ? "Using "+label+"." : "Couldn’t save the temperature units.";
  }
  if(id==="compare" || id==="storms"){
    if(!spot)return "Choose a location first.";
    if(!knotPanel.hidden)await setKnotFace(false,null,true);
    signal.throwIfAborted();
    if(id==="storms")leaveChat();
    clearAskView();
    const control=id==="compare" ? $("home-compare-open") : $("home-watch-open");
    const state=id==="compare" ? "aria-pressed" : "aria-expanded";
    if(control.getAttribute(state)!=="true")control.click();
    return control.getAttribute(state)==="true" ? (id==="compare" ? "Year comparison is open." : "Storm changes are open.") :
      "Couldn’t open that view.";
  }
  const settings={fields:["data-history-mode","fields"],art:["data-history-mode","art"],cells:["data-history-mode","cells"],
    single:["data-history-mode","single"],daily:["data-period","0"],hourly:["data-period","1"],
    moreHistory:["data-horizon","10"],lessHistory:["data-horizon","3"]};
  if(Object.hasOwn(settings,id)){
    if(!spot)return "Choose a location first.";
    if(!knotPanel.hidden)await setKnotFace(false,null,true);
    signal.throwIfAborted();
    clearAskView();
    const [attribute,value]=settings[id];
    const control=forecastOptions.querySelector("button["+attribute+'="'+value+'"]');
    if(!control)return "That forecast display is unavailable.";
    if(control.getAttribute("aria-pressed")!=="true")control.click();
    return control.getAttribute("aria-pressed")==="true" ? "Showing "+control.textContent.trim().toLowerCase()+"." :
      "Couldn’t change the forecast display.";
  }
  return "That action isn’t available.";
}
const homeAsk = mountHomeAsk({
  profile: activeProfile(),
  researchScope,
  nativePlan: runNativeAsk,
  nativePoint: () => spot && {latitude:spot.latitude,longitude:spot.longitude,timezone:spot.timezone},
  rememberedPlace: () => initialWeatherPlace({ rememberedOnly: true }),
  homeContext: () => spot ? {place:validWeatherPlace(spot), prefix:weatherLocationPrefix} : null,
  weatherUi,
  appAction:performAskAppAction,
  showResearch:showResearchPresentation,
  weatherView:weatherCard,
  context() {
    const localToday = today();
    return { today: localToday, selected: weatherDay ?? localToday, forecastModel: forecastSlugOf(sources.query().forecastSource) };
  },
  plan: (payload, signal) => fetchData("planHomeAsk", signal, payload),
  readModels: () => fetchData("homeAskModels"),
  open: showAskCard,
  onQuestion: () => { urlTouchedByAsk = true; clearAskAnnotations(); },
  clear() {
    const restore = askShowingSearch || askShowingDetail;
    clearAskView();
    if (restore) {
      urlTouched = true;
      queueWeatherLink();
    }
  },
});
void mountWeatherWebMcp({
  today,
  async readDay(card,signal) {
    if (!spot) throw new Error("Choose a forecast location on the page first.");
    const place = spot;
    if (card.date >= today() && outsideAskForecast(card.date,today())) throw new Error("That date is beyond the forecast window.");
    const result=await readAskView(card,{
      fetchData, today:today(), forecast, readSky:readDaySky,
      params: extra => params({ ...sources.query(), ...forecastElevationParams(place), ...extra }),
    },signal);
    if (spot !== place) throw new Error("The selected place changed. Try again.");
    return result.model;
  },
  openWeather(card,signal) {
    signal.throwIfAborted();
    const valid = validateAskCard(card,today());
    if (!valid) throw new Error("That weather view or date is unavailable.");
    homeAsk.leaveTranscript();
    return showAskCard(valid,signal,undefined,undefined,{preserveChatBinding:false});
  },
  openScreen(id,signal) {
    return performAskAppAction(id,{signal,leaveChat:homeAsk.leaveTranscript});
  },
});
mountTabAgent({
  button:$("home-tab-agent-open"), stop:$("home-tab-agent-stop"), dialog:$("home-tab-agent-dialog"),
  async applyView(raw,signal) {
    const card=validateAskCard(raw,today());
    if(!card || !["forecast","day","history","marine","sky"].includes(card.view)) throw Error("That weather view isn’t available.");
    if(signal.aborted) return;
    await showAskCard(card,signal);
  },
});
askBack.addEventListener("click", () => homeAsk.dismiss());
searchPanel.addEventListener("click", event => {
  if (!askShowingSearch || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  const link = event.target.closest("a");
  if (link?.hasAttribute("data-weather-search-back")) {
    event.preventDefault();
    homeAsk.dismiss();
  } else if (link?.dataset.askDay) {
    event.preventDefault();
    void homeAsk.ask(link.dataset.askLead
      ? "Show " + link.dataset.askLead + " days out for " + link.dataset.askDay
      : "Show " + link.dataset.askDay);
  } else if (link?.origin === location.origin && link.pathname.startsWith(appRoot.pathname)) {
    const path = parseWeatherLocationPath("/" + link.pathname.slice(appRoot.pathname.length)).path;
    if (weatherSearchPagePath.test(path)) {
      event.preventDefault();
      void homeAsk.ask(path);
    }
  }
});
const calendarRibbon = $("home-calendar-ribbon");
function closeCalendarForecast(restore = true) {
  if (!calendarEvent) return;
  const previous = calendarReturn;
  calendarEvent = calendarReturn = undefined;
  calendarSelecting = false;
  calendarRibbon.hidden = true;
  if (restore && previous) {
    if (!previous.place) { places.open(); return; }
    select(previous.place, false, false, false);
    void loadForecast().then(() => {
      if (!calendarEvent && previous.date) carousel.restoreDate(previous.date);
    });
  } else if (restore) {
    shown = null;
    carousel.refresh();
  }
}
async function showCalendarForecast(event) {
  closeUpcomingGrid();
  const next = validWeatherPlace(event?.place);
  if (!next) return;
  const original = calendarReturn;
  closeCalendarForecast(false);
  clearAskView();
  timeline.close();
  const same = spot && spot.latitude === next.latitude && spot.longitude === next.longitude && spot.timezone === next.timezone;
  calendarReturn = original ?? (same ? undefined : { place: spot, date: weatherDay });
  calendarEvent = event;
  calendarSelecting = true;
  calendarRibbon.hidden = false;
  calendarRibbon.querySelector("strong").textContent = event.title;
  const status = calendarRibbon.querySelector("span");
  const timeLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: next.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(Date.parse(event.startsAt));
  const endLabel = event.endsAt ? "–" + new Intl.DateTimeFormat("en-US", {
    timeZone: next.timezone, hour: "numeric", minute: "2-digit",
  }).format(Date.parse(event.endsAt)) : "";
  const eventLabel = timeLabel + endLabel;
  status.textContent = eventLabel + " · Checking forecast…";
  try {
    if (!same) select(next, false, false, false);
    if (!same || !forecast) await loadForecast({ keepDay: Boolean(same) });
    if (calendarEvent !== event) return;
    const days = (forecast?.days ?? []).filter(day => day.date >= today());
    const hasDay = days.some(day => day.date === event.date);
    const hasHour = hasDay && (forecast?.hours ?? []).some(hour => calendarForecastTime(event, hour.time));
    const last = days.map(day => day.date).sort().at(-1);
    if (hasDay) {
      shown = null;
      carousel.restoreDate(event.date);
      carousel.refresh();
    }
    status.textContent = eventLabel + " · " + (!hasDay
      ? last && event.date > last ? "Beyond the forecast window" : "Forecast unavailable"
      : hasHour ? "Hourly forecast highlighted" : "Daily forecast only");
    calendarRibbon.scrollIntoView({ block: "nearest" });
  } finally { if (calendarEvent === event) calendarSelecting = false; }
}
calendarRibbon.querySelector("button").addEventListener("click", () => closeCalendarForecast());
const calendarRead = signal => fetchData("listCalendarEvents", signal, {});
const calendarPlaceParams = place => ({
  latitude: place.latitude, longitude: place.longitude, name: place.name, timezone: place.timezone,
  ...(place.region ? { region: place.region } : {}), ...sources.query(), ...forecastElevationParams(place),
});
const calendarFetch = (place, signal) => fetchData("homeForecast?" + new URLSearchParams(calendarPlaceParams(place)), signal);
const calendarTrigger = $("home-calendar-open");
const upcomingWeather = mountUpcomingWeather({
  panel: $("home-upcoming"),
  read: calendarRead,
  show: showCalendarForecast,
  fetchForecast: calendarFetch,
  formatForecast(data, event) {
    const day = (data?.days ?? []).find(item => item.date === event.date);
    if (!day) {
      const last = (data?.days ?? []).map(item => item.date).sort().at(-1);
      return last && event.date > last ? "Beyond forecast window" : "Forecast unavailable";
    }
    const hour = (data?.hours ?? []).find(item => calendarForecastTime(event, item.time));
    const usableHour = hour && (Number.isFinite(hour.temperature ?? hour.high) || Object.hasOwn(weatherIconLabels, hour.condition));
    const model = usableHour ? hour : day;
    const condition = weatherIconLabels[forecastPrecipitation(model).condition];
    const values = usableHour ? [model.temperature ?? model.high] : [model.high, model.low];
    const temps = values.filter(Number.isFinite).map(temp).join(" / ");
    return [temps, condition, usableHour ? null : "Daily", data.stale ? "Saved" : null].filter(Boolean).join(" · ");
  },
});
const homeCalendar = mountHomeCalendar({
  dialog: $("home-calendar"),
  current: () => ({ place: spot, date: weatherDay, today: today() }),
  read: calendarRead,
  changed: () => { void upcomingWeather.refresh(); if (calendarTrigger.getAttribute("aria-expanded") === "true") upcomingGrid.refresh(); },
  save: (event, signal) => fetchData("saveCalendarEvent", signal, event),
  remove: (id, signal) => fetchData("deleteCalendarEvent", signal, { id }),
  search: async (name, signal) => {
    const result = await fetchData("searchPlaces?" + new URLSearchParams({ name }), signal);
    return Array.isArray(result) ? result : [];
  },
  show: showCalendarForecast,
});
setWeatherPreviewEventHandler(homeCalendar.openNew);
const calendarDateTrack = $("home-day-track");
function dateForCalendarShortcut(event, usePointer) {
  const target = event.target.closest?.("[data-forecast-column], li[data-date]");
  const direct = target ? dateKey(target.dataset.forecastColumn ?? target.dataset.date) : null;
  if (direct || !usePointer || !event.target.closest?.("#home-forecast-history")) return direct;
  // The continuous art and empty matrix cells are still inside a date column.
  const hit = [...$("home-days").querySelectorAll(":scope > li[data-date]")].find(tile => {
    const { left, right } = tile.getBoundingClientRect();
    return event.clientX >= left && event.clientX < right;
  });
  return dateKey(hit?.dataset.date);
}
function calendarColumnShortcut(event, usePointer) {
  const date = dateForCalendarShortcut(event, usePointer);
  if (!date) return;
  event.preventDefault();
  dismissWeatherPreviewWithin(calendarDateTrack);
  homeCalendar.openNew({ date });
}
calendarDateTrack.addEventListener("contextmenu", event => calendarColumnShortcut(event, true));
calendarDateTrack.addEventListener("keydown", event => {
  if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") calendarColumnShortcut(event, false);
});
const upcomingGrid = mountUpcomingCalendarGrid({
  root: $("home-calendar-grid"),
  read: calendarRead,
  fetchForecast: calendarFetch,
  fetchHistory: (place, end, signal) => fetchData("homeForecastHistory?" + new URLSearchParams({
    ...calendarPlaceParams(place), end, includeActuals: "0",
  }), signal),
  show: showCalendarForecast,
  add: () => homeCalendar.openNew(),
  manage: () => homeCalendar.openManager(),
  onClose: () => { closeUpcomingGrid(); calendarTrigger.focus(); },
});
function closeUpcomingGrid() {
  if (calendarTrigger.getAttribute("aria-expanded") !== "true") return;
  upcomingGrid.close();
  calendarTrigger.setAttribute("aria-expanded", "false");
  weatherCard.classList.remove("home-calendar-grid-open");
  sizeHeaderArt();
}
calendarTrigger.addEventListener("click", () => {
  if (calendarTrigger.getAttribute("aria-expanded") === "true") { closeUpcomingGrid(); return; }
  clearAskView();
  timeline.close();
  if (upcomingGrid.open() === false) return;
  calendarTrigger.setAttribute("aria-expanded", "true");
  weatherCard.classList.add("home-calendar-grid-open");
  sizeHeaderArt();
});
if (weatherSearchOpen) document.body.classList.add("home-search-open");
else void upcomingWeather.refresh();
$("home-places-open").addEventListener("click", () => places.open());
for (const close of document.querySelectorAll("[data-close]")) close.addEventListener("click", () => close.closest("dialog").close());
let placeLinkRequest;
function forgetLinkedPlace() {
  placeLinkRequest?.abort();
  weatherLocationPrefix = "/here";
  const url = new URL(location.href);
  for (const key of ["latitude", "longitude", "timezone", "name", "elevation", "chat"]) url.searchParams.delete(key);
  url.pathname = weatherAddressPath(parseWeatherLocationPath("/" + url.pathname.slice(appRoot.pathname.length)).path);
  try { history.replaceState(history.state, "", url); } catch { /* A change of place can still be used this session. */ }
}
function openLinkedAskCard() {
  if (startingAskCard.view === "search") {
    // A direct archive link should show progress immediately and keep its URL
    // while the weather grid and archive load independently.
    void showAskCard(startingAskCard,AbortSignal.timeout(120_000),undefined,undefined,{revealLinkedSearch:true}).catch(()=>{
      urlCommandHint("Couldn’t open that weather result. Try the link again.");
    });
    return;
  }
  const day = resolveWeatherDate(startingAskCard.date,linkedCoast ? coastToday(linkedCoast) : today());
  if (day) {
    askShowingDetail = true;
    const { model: _model, ...card } = startingAskCard;
    void homeAsk.openLink({ ...card, date: day });
  } else status.textContent = "That date isn’t valid.";
}
function urlCommandHint(message, label, callback) {
  const hint = $("home-ask-path-hint");
  hint.hidden = false;
  hint.querySelector("[data-weather-url-status]").textContent = message;
  const control = hint.querySelector("button");
  control.hidden = !callback;
  control.textContent = label || "";
  control.onclick = callback || null;
}
async function runIncomingUrlCommand(input) {
  if (!input || processedUrlCommand) return;
  const localToday = today();
  let plan;
  try { plan = planHomeUrlCommand(input,{today:localToday,selected:weatherDay ?? localToday}); }
  catch { plan = {error:"This weather link isn’t valid."}; }
  const signal = AbortSignal.timeout(120_000);
  const action = async () => {
    try {
      const message = await performAskAppAction(plan.action,{signal:AbortSignal.timeout(20_000),leaveChat:homeAsk.leaveTranscript});
      if (/couldn|unavailable|doesn.t have|choose a location/i.test(message)) urlCommandHint(message);
      else $("home-ask-path-hint").hidden = true;
    } catch { urlCommandHint("Couldn’t open that weather command."); }
  };
  if (plan.error) { processedUrlCommand = true; urlCommandHint(plan.error); return; }
  if (!spot && !plan.card?.location && !(plan.action && (!plan.automatic || ["knots","places","options","guide"].includes(plan.action)))) {
    urlCommandHint("Choose a location to use this weather link.", "Choose location", () => places.open());
    return;
  }
  processedUrlCommand = true;
  if (plan.action) {
    if (plan.automatic) await action();
    else urlCommandHint("This link requests a display change.", "Apply", action);
  } else if (plan.card) {
    $("home-ask-path-hint").hidden = true;
    if (plan.card.view === "reply") { urlCommandHint(plan.card.message); return; }
    try { await showAskCard(plan.card,signal,undefined,undefined,{preserveChatBinding:false,revealLinkedSearch:true}); }
    catch { urlCommandHint("Couldn’t open that weather result. Check the place and date."); }
  } else {
    urlCommandHint("This question needs AI interpretation.", "Review question", () => {
      // Opening a URL does not call a model. Review the text in Ask and press Send.
      homeAsk.prefill(plan.question);
    });
  }
}
function startWeather(place, { remember = false } = {}) {
  document.body.classList.remove("home-link-place-pending");
  if (!startingKnot && !unknownLinkQuestion && !incomingUrlCommand) {
    const url = new URL(location.href);
    url.pathname = weatherAddressPath(relativePath,linkedCoast ? "/in/"+linkedCoast.id : weatherLocationPrefix);
    if (url.href !== location.href) {
      try { history.replaceState(history.state, "", url); } catch { /* Weather does not require URL writes. */ }
    }
  }
  select(place, false, remember);
  if (incomingUrlCommand) void runIncomingUrlCommand(incomingUrlCommand);
  else if (startingKnot && knotPanel.hidden) void setKnotFace(true, startingKnot);
  else if (startingAskCard) openLinkedAskCard();
  else if (!weatherSearchOpen && !unknownLinkQuestion && !weatherCard.hasAttribute("data-surf")) coach.openFirstVisit();
  if (unknownLinkQuestion && !incomingUrlCommand)
    urlCommandHint("Review this linked weather question.", "Review question", () => homeAsk.prefill(unknownLinkQuestion));
}
$("home-copy-place-link").addEventListener("click", async () => {
  if (!spot) return;
  const url = new URL(location.href);
  const tail = parseWeatherLocationPath("/" + url.pathname.slice(appRoot.pathname.length)).path;
  const point = "/at/" + Number(spot.latitude.toFixed(8)) + "/" + Number(spot.longitude.toFixed(8));
  url.pathname = weatherAddressPath(tail, point);
  for (const key of ["latitude", "longitude", "timezone", "name", "elevation", "chat"]) url.searchParams.delete(key);
  try {
    await navigator.clipboard.writeText(url.href);
    placeStatus.textContent = "Link to this place copied.";
  } catch {
    const field = $("home-share-place-url");
    field.value = url.href;
    field.hidden = false;
    field.select();
  }
});
async function startLinkedPlace() {
  const req = new AbortController();
  placeLinkRequest = req;
  document.body.classList.add("home-link-place-pending");
  weatherCard.setAttribute("data-forecast-loading", "");
  $("home-place").textContent = incomingLocation.names?.[0] ?? "Pinned location";
  now.textContent = "Finding the location…";
  try {
    const read = (method, data, signal) => fetchData(method + "?" + new URLSearchParams(data), signal);
    const options = await resolveLinkPlace(incomingLocation, read, AbortSignal.any([req.signal, AbortSignal.timeout(6500)]));
    if (req.signal.aborted) return;
    if (options.length === 1) { startWeather(options[0]); return; }
    weatherCard.removeAttribute("data-forecast-loading");
    now.textContent = options.length ? "Which place did you mean?" : "No matching place. Check the link or choose a location.";
    if (options.length) {
      const list = make("div", null, "home-link-place-options");
      for (const option of options.slice(0, 6)) {
        list.append(button(option.name + (option.region ? " · " + option.region : ""), () => {
          weatherLocationPrefix = "/at/" + Number(option.latitude.toFixed(8)) + "/" + Number(option.longitude.toFixed(8));
          startWeather(option);
        }));
      }
      now.append(list);
    }
  } catch {
    if (!req.signal.aborted) {
      weatherCard.removeAttribute("data-forecast-loading");
      now.textContent = incomingLocation.invalid ? "This location link is invalid." : "Couldn’t find this location. Choose a place or try the link again.";
    }
  }
}
if (!spot || incomingPin) {
  if (incomingPin) spot = null; // An explicit shared place wins over preferences.
  if (incomingPin) {
    document.body.classList.add("home-no-place");
    now.textContent = "Finding the location…";
  } else if (!locatingWeather) paintUnlocated();
  $("home-copy-place-link").hidden = true;
}
if (incomingPin) void startLinkedPlace();
else if (spot) { startWeather(spot); labelDetectedPlace(); }
else if (incomingUrlCommand) void runIncomingUrlCommand(incomingUrlCommand);
else if (linkedCoast) openLinkedAskCard();
else if (startingKnot) void setKnotFace(true, startingKnot);

// Refresh the archive view after an explicit connection finishes transferring data.
window.addEventListener("regardless:weather-synced", () => carousel.reloadPast());
