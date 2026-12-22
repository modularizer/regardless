/** The client executes shared weather handlers for same-origin app requests. */
import { syncServerConnection } from "./server-connection.js";
import { configureBrowserWeatherSql } from "./daily-weather-database.js";
import { rasterSyncRoute } from "../sync/raster.js";
import { homeLayoutSyncRoute } from "../sync/home-layout.js";
import { webcamSyncRoute } from "../sync/webcam.js";
import { reportSyncRoute, checkinSyncRoute } from "../sync/reports.js";
import { trailSyncRoute } from "../sync/trails.js";
import { wardrobeSyncRoute } from "../sync/wardrobe.js";
import { personalLogSyncRoute } from "../sync/personal-log.js";
import { weatherSyncRoute } from "../sync/archive-sync.js";
import { cloudflareAskPath } from "./cloudflare-question-model.js";
import { homeAskModels } from "./history-plan-platform.js";
import { planHomeAsk } from "../answer-tools/home-ask-plan.js";
import { historicalAnswer } from "../answer-tools/history.js";
import { planObservation } from "../answer-tools/observation-plan.js";
import { planHouseholdObservation } from "../answer-tools/household-observation.js";
import { evaluateOutfit, parseOutfitInput } from "../answer-tools/outfit-domain.js";
import { outfitAnswerWith } from "../answer-tools/outfit-weather-domain.js";
import { primaryProfileId } from "../storage/household-domain.js";
import { weatherReadHandlers } from "../weather/home-handlers.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { browserWeeklyForecastEvolution } from "./weekly-forecast.js";
import { browserAdditionalHandler } from "./additional-reads.js";
import { handleBrowserPersonal } from "./personal-routes.js";
import { handleBrowserHomeLayout } from "./home-settings.js";
import { handleBrowserReports } from "./reports-checkins.js";
import { handleBrowserWebcam } from "./webcam-routes.js";
import { handleBrowserRaster } from "./raster-archive.js";
import { handleBrowserSports } from "./sports-routes.js";
import { localPersonal } from "./personal-store.js";
import { browserSurfCatalog,browserSurfForecast } from "./surf-forecast.js";
import { installBrowserModelSettings } from "./question-model-settings.js";

document.documentElement.dataset.runtime = "browser";
declare const __BROWSER_BUILD_ASSETS__: readonly string[];
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", installBrowserModelSettings, { once: true });
else installBrowserModelSettings();
const nativeFetch = globalThis.fetch.bind(globalThis);
const entry = document.currentScript;
if (!(entry instanceof HTMLScriptElement)) throw new Error("Initialize the local weather runtime from its script.");
const base = new URL("./", entry.src);
const surfCatalog = browserSurfCatalog(base,nativeFetch);
configureBrowserWeatherSql(new URL("local-weather-sql/worker.js", base));
const assets = new Set(__BROWSER_BUILD_ASSETS__);
const defaults: Record<string, unknown> = {
  homeCollectionPlaces: { places: [] },
  getServiceStatus: { status: "running", runtime: "browser", explorer: true, collecting: false, localArchive: true },
};
const handlers = new Map(Object.entries({ ...weatherReadHandlers, weeklyForecastEvolution: browserWeeklyForecastEvolution }));
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function readJSON(request: Request): Promise<unknown> {
  if (!request.body || request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    throw Object.assign(new Error("Expected JSON."), { status: 415 });
  try { return JSON.parse(new TextDecoder().decode(await boundedBytes(request.body, 128_000))); }
  catch { throw Object.assign(new Error("This request is too large or is not valid JSON."), { status: 400 }); }
}

async function draft(input: unknown, owner: string) {
  const question = input && typeof input === "object" && "question" in input ? input.question : undefined;
  if (typeof question === "string" && /\b(wore|wearing|felt|took off|put on|kept|added)\b/i.test(question)) {
    const { profiles } = await localPersonal.profiles();
    const household = await planHouseholdObservation(question, profiles, owner);
    if (household) return household;
  }
  return planObservation(input);
}
const browserPosts = new Map<string, (input: unknown, owner: string, signal?: AbortSignal) => Promise<unknown>>([
  ["connectWeatherServer", (input) => syncServerConnection(input)],
  ["planHomeAsk", (input, _owner, signal) => planHomeAsk(input, undefined, signal)],
  ["askHistory", (input) => historicalAnswer(input)],
  ["draftObservation", draft],
  ["listCalendarEvents", (_input, owner) => localPersonal.calendarEvents(owner)],
  ["saveCalendarEvent", (input, owner) => localPersonal.saveCalendarEvent(owner, input)],
  ["deleteCalendarEvent", (input, owner) => localPersonal.deleteCalendarEvent(owner, input)],
  ["askOutfit", (input, owner) => outfitAnswerWith(input, async value => {
    const target = parseOutfitInput(value);
    return evaluateOutfit(target, await localPersonal.outfitObservations(owner, target));
  })],
]);

globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input.toString(), document.baseURI);
  if (url.pathname === cloudflareAskPath || url.origin !== base.origin || !url.pathname.startsWith(base.pathname) || [weatherSyncRoute, rasterSyncRoute, homeLayoutSyncRoute, personalLogSyncRoute, wardrobeSyncRoute, trailSyncRoute, webcamSyncRoute, reportSyncRoute, checkinSyncRoute].some(route => url.pathname === route))
    return nativeFetch(input, options);
  const route = url.pathname.slice(base.pathname.length);
  if (assets.has(route) || !route || route.endsWith("/")) return nativeFetch(input, options);

  const request = new Request(input instanceof Request ? input : url, options);
  const { method, signal } = request;
  signal.throwIfAborted();
  const personal = await handleBrowserPersonal(route, url, request);
  if (personal) return personal;
  const sports = await handleBrowserSports(route, url, request);
  if (sports) return sports;
  const webcam = await handleBrowserWebcam(route, url, request, base);
  if (webcam) return webcam;
  const raster = await handleBrowserRaster(route, url, request);
  if (raster) return raster;
  const reports = await handleBrowserReports(route, request);
  if (reports) return reports;
  const home = await handleBrowserHomeLayout(route, request);
  if (home) return home;
  if (method === "GET" && route === "homeAskModels") {
    const models = (await homeAskModels()).map(model => ({ ...model, local: model.id === "browser-device" }));
    return json({ models, preferred: models.find(model => model.local)?.id });
  }
  if (method === "GET" && Object.hasOwn(defaults, route)) return json(defaults[route]);
  const handler = method === "GET" ? (
    route === "homeSurfForecast" ? (query: Record<string, string>) => browserSurfForecast(query, surfCatalog) : handlers.get(route)
  ) : undefined;
  const post = method === "POST" ? browserPosts.get(route) : undefined;
  const additional = browserAdditionalHandler(route, method, request.headers.get("x-regardless-profile") ?? primaryProfileId);
  if (!handler && !post && !additional)
    return json({ code: "browser_runtime_unavailable", error: "This feature is not available in the browser-only build yet." }, 501);

  try {
    let result;
    if (method === "POST" && (post || additional)) {
      if (request.headers.get("x-regardless-local") !== "1") return json({ error: "Only the local dashboard can use this action." }, 403);
      const body = await readJSON(request);
      result = post ? await post(body, request.headers.get("x-regardless-profile") ?? primaryProfileId, signal) : await additional?.(body);
    } else {
      const query = Object.fromEntries(url.searchParams);
      result = handler ? await handler(query) : await additional?.(query);
    }
    signal.throwIfAborted();
    return json(result);
  } catch (cause) {
    signal.throwIfAborted();
    const rawStatus = cause && typeof cause === "object" && "status" in cause ? cause.status : null;
    const status = typeof rawStatus === "number" && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 503;
    const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
    const error = ((status < 500 || route === "askOutfit" || typeof code === "string") && cause instanceof Error)
      ? cause.message : "The provider could not be reached directly and there is no usable saved result for this request.";
    return json({ error, code: typeof code === "string" ? code : "weather_archive_browser_unavailable" }, status);
  }
};


