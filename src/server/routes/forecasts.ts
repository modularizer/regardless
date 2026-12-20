/** Forecast blends, trust rules, history and change watches. */
import { currentForecastHistory } from "../../answer-tools/current-forecast-history.js";
import { forecastBlend } from "../../answer-tools/forecast-blend.js";
import {
  createForecastChangeWatch,
  listForecastChangeNotices,
  listForecastChangeWatches,
  stopForecastChangeWatch,
} from "../../answer-tools/forecast-change-watches.js";
import {
  draftTrustPolicy,
  readForecastTrustPolicy,
  saveForecastTrustPolicy,
  trustSources,
} from "../../answer-tools/forecast-trust-policy.js";
import { homePageCaptureSources, homePageCaptureWeather } from "../../answer-tools/home-page-captures.js";
import { automaticPageForecast, collectPublicForecastPages, isAutomaticPageSource } from "../../answer-tools/default-page-forecasts.js";
import { record } from "../../weather/model.js";
import { readHomeSnapshot } from "../../archive/home-weather-snapshots.js";
import { providerDatabase } from "../../weather/provider-archive.js";
import { homeForecastHandlers } from "../../weather/home-handlers.js";
import { weatherLanding } from "../../answer-tools/weather-landing.js";
import { weeklyForecastEvolution } from "../../answer-tools/weekly-forecast-evolution.js";
import { parseForecastWatchDraft } from "../../answer-tools/forecast-watch-domain.js";
import { localDatabase } from "../../webcams/archive.js";
import { sensorError } from "../http-errors.js";
import type { LogResponse, HttpApp } from "../http-types.js";
import { sensorGet, sensorId, sensorPost } from "../http.js";

export function mountForecastRoutes(app: HttpApp): void {
  sensorGet(app, "homePageCaptureSources", async (db, query) => {
    const [manual, automatic] = await Promise.all([homePageCaptureSources(db, query), collectPublicForecastPages(db, query)]);
    const sources = new Map(manual.sources.map((source) => [source.id, source]));
    for (const page of automatic) if (page.state === "ready") sources.set(page.id, page);
    return { automatic, sources: [...sources.values()] };
  });
  sensorGet(app, "homePageCaptureForecast", async (db, query) => {
    if (!isAutomaticPageSource(record(query).forecastSource)) return homePageCaptureWeather(db, query, false);
    const routine = await automaticPageForecast(db, query, false);
    if ("days" in routine && routine.days?.length && !routine.stale) return routine;
    const recovered = await homePageCaptureWeather(db, query, false);
    if ("days" in recovered && recovered.days?.length && (!routine.days?.length || (recovered.retrievedAt ?? "") >= (routine.retrievedAt ?? "")))
      return recovered;
    return routine;
  });
  sensorGet(app, "homePageCaptureHistory", async (db, query) => {
    if (!isAutomaticPageSource(record(query).forecastSource)) return homePageCaptureWeather(db, query, true);
    const [routine, recovered] = await Promise.all([automaticPageForecast(db, query, true), homePageCaptureWeather(db, query, true)]);
    if (!("forecasts" in routine) || !routine.forecasts || !("forecasts" in recovered) || !recovered.forecasts) return routine;
    const fallback = new Map(recovered.forecasts.map((row) => [row.lead, row.days]));
    const forecasts = routine.forecasts.map((row) => {
      const recoveredDays = fallback.get(row.lead) ?? [];
      const days = new Map<string, (typeof row.days)[number] | (typeof recoveredDays)[number]>(recoveredDays.map((day) => [day.date, day]));
      for (const day of row.days)
        if (!days.has(day.date) || (days.get(day.date)?.capturedAt ?? "") <= day.capturedAt) days.set(day.date, day);
      return { lead: row.lead, days: [...days.values()] };
    });
    return { ...routine, forecasts };
  });
  for (const [route, handler] of Object.entries(homeForecastHandlers)) {
    app.get("/" + route, async (req: { query: unknown }, res: LogResponse) => {
      try {
        const useSnapshot=process.env.DATABASE_URL && ["homeForecast","homeForecastHistory","homeForecastContext","homePastWeather"].includes(route);
        const now=new Date();
        res.json(await (useSnapshot ? readHomeSnapshot<unknown>(providerDatabase(),route,req.query,now,()=>handler(req.query,now)) : handler(req.query,now)));
      } catch (error) {
        sensorError(res, error);
      }
    });
  }
  app.get("/forecastBlend", async (req: { query: unknown }, res: LogResponse) => {
    try {
      res.json(await forecastBlend(localDatabase(), req.query));
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.get("/forecastTrustPolicy", async (_req: unknown, res: LogResponse) => {
    try {
      res.json({ ...(await readForecastTrustPolicy(localDatabase())), sources: trustSources });
    } catch (error) {
      sensorError(res, error);
    }
  });
  sensorPost(app, "draftForecastTrustPolicy", (_db, input) => Promise.resolve(draftTrustPolicy(input)));
  sensorPost(app, "saveForecastTrustPolicy", saveForecastTrustPolicy);
  app.get("/currentForecastHistory", async (req: { query: unknown }, res: LogResponse) => {
    try {
      res.json(await currentForecastHistory(localDatabase(), req.query));
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.get("/weatherLanding", async (req: { query: unknown }, res: LogResponse) => {
    try {
      res.json(await weatherLanding(localDatabase(), req.query));
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.get("/weeklyForecastEvolution", async (req: { query: unknown }, res: LogResponse) => {
    try {
      res.json(await weeklyForecastEvolution(localDatabase(), req.query));
    } catch (error) {
      sensorError(res, error);
    }
  });
  sensorGet(app, "forecastChangeWatches", async (db) => ({ watches: await listForecastChangeWatches(db) }));
  sensorGet(app, "forecastChangeNotices", async (db) => ({ notices: await listForecastChangeNotices(db) }));
  sensorPost(
    app,
    "createForecastChangeWatch",
    (db, input) => {
      const now = new Date();
      const { timezone: _zone, ...plan } = parseForecastWatchDraft(input, now);
      return createForecastChangeWatch(db, plan, now);
    },
    201,
  );
  sensorPost(app, "stopForecastChangeWatch", (db, input) => stopForecastChangeWatch(db, sensorId(input)));
}
