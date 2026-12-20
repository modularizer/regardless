/** Weather log, custom metrics, household, reports, check-ins and questions. */
import { deleteCalendarEvent, listCalendarEvents, saveCalendarEvent } from "../../personal-weather/calendar.js";
import { parseCheckinFromLocalTime, finishCheckin, listCheckins, saveCheckin } from "../../answer-tools/checkins.js";
import { listCustomReports, parseCustomReportSpec, saveCustomReport } from "../../answer-tools/custom-reports.js";
import { answerTool, answeringTools } from "../../answer-tools/dispatch.js";
import { historicalAnswer } from "../../answer-tools/history.js";
import { planHouseholdObservation } from "../../answer-tools/household-observation.js";
import { saveHouseholdObservations } from "../../answer-tools/household-save.js";
import { planObservation } from "../../answer-tools/observation-plan.js";
import { SnowVerificationError } from "../../answer-tools/snow.js";
import { listCustomMetrics, saveCustomMetric } from "../../personal-weather/custom-metrics.js";
import { personalWeatherDay, savePersonalWeather } from "../../personal-weather/log.js";
import { listHouseholdProfiles, saveHouseholdProfile } from "../../storage/household.js";
import { personalOwner } from "../../storage/personal-scope.js";
import { localDatabase } from "../../webcams/archive.js";
import { logError, sensorError } from "../http-errors.js";
import type { LocalWriteRequest, LogResponse, HttpApp } from "../http-types.js";
import { localWrite, sensorGet, sensorPost } from "../http.js";

export function mountPersonalRoutes(app: HttpApp): void {
  app.get("/getPersonalWeather", async (req: { query: unknown }, res: LogResponse) => {
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to use your weather log." });
      return;
    }
    try {
      res.json(await personalWeatherDay(db, req.query));
    } catch (error) {
      logError(res, error);
    }
  });
  app.post("/savePersonalWeather", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to use your weather log." });
      return;
    }
    try {
      res.status(201).json(await savePersonalWeather(db, req.body));
    } catch (error) {
      logError(res, error);
    }
  });
  app.get("/customMetrics", async (_req: unknown, res: LogResponse) => {
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to use custom metrics." });
      return;
    }
    try {
      res.json({ metrics: await listCustomMetrics(db) });
    } catch (error) {
      logError(res, error);
    }
  });
  app.post("/saveCustomMetric", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to use custom metrics." });
      return;
    }
    try {
      res.status(201).json(await saveCustomMetric(db, req.body));
    } catch (error) {
      logError(res, error);
    }
  });
  sensorGet(app, "householdProfiles", async (db) => ({ profiles: await listHouseholdProfiles(db) }));
  sensorPost(app, "saveHouseholdProfile", saveHouseholdProfile, 201);
  sensorPost(app, "saveHouseholdObservations", saveHouseholdObservations, 201);
  sensorGet(app, "customReports", (db) => listCustomReports(db));
  sensorPost(app, "previewCustomReport", (_db, input) => Promise.resolve({ spec: parseCustomReportSpec(input) }));
  sensorPost(app, "saveCustomReport", saveCustomReport, 201);
  sensorPost(app, "listCalendarEvents", db => listCalendarEvents(db));
  sensorPost(app, "saveCalendarEvent", saveCalendarEvent, 201);
  sensorPost(app, "deleteCalendarEvent", deleteCalendarEvent);
  sensorGet(app, "askCheckins", (db) => listCheckins(db));
  sensorPost(app, "saveAskCheckin", (db, input) => saveCheckin(db, parseCheckinFromLocalTime(input)), 201);
  sensorPost(app, "finishAskCheckin", (db, input) => finishCheckin(db, input).then((next) => next ?? { completed: true }));
  app.post("/draftObservation", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    try {
      const db = localDatabase();
      const input = req.body && typeof req.body === "object" && "question" in req.body ? req.body.question : undefined;
      if (db && typeof input === "string" && /\b(wore|wearing|felt|took off|put on|kept|added)\b/i.test(input)) {
        const plan = await planHouseholdObservation(input, await listHouseholdProfiles(db), personalOwner());
        if (plan) {
          res.json(plan);
          return;
        }
      }
      res.json(await planObservation(req.body));
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.post("/askHistory", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    try {
      res.json(await historicalAnswer(req.body));
    } catch (error) {
      sensorError(res, error);
    }
  });
  sensorPost(app, "askOutfit", (db, input) => answerTool(db, "outfit", input));
  sensorGet(app, "askSnow", (db, input) => {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new SnowVerificationError("Choose a place and lead time.");
    const query = Object.fromEntries(Object.entries(input));
    for (const key of ["latitude", "longitude", "leadDays"]) {
      if (typeof query[key] === "string" && query[key].trim()) query[key] = Number(query[key]);
    }
    return answerTool(db, "snow", query);
  });
  app.get("/answerTools", (_req: unknown, res: LogResponse) => res.json({ version: 1, tools: answeringTools }));
}


