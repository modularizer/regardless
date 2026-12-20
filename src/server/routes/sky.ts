/** Sun, moon and aurora. */
import { listAstronomyDays, saveAstronomyDay } from "../../astronomy/archive.js";
import { AstronomyInputError, astronomyDayBounds, calculateAstronomyDay } from "../../astronomy/day.js";
import { captureAuroraForecast, listAuroraForecasts } from "../../aurora/archive.js";
import { listAuroraObservations, saveAuroraObservation } from "../../aurora/observations.js";
import { getAuroraForecast } from "../../aurora/provider.js";
import { resolveLocalTime } from "../../personal-weather/log.js";
import { localDatabase } from "../../webcams/archive.js";
import { logError } from "../http-errors.js";
import type { LocalWriteRequest, LogResponse, HttpApp } from "../http-types.js";
import { localWrite } from "../http.js";

function skyRequest(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AstronomyInputError("Choose a location and date.");
  const values: Record<string, unknown> = Object.fromEntries(Object.entries(input));
  const numeric = (value: unknown) => (typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN);
  const latitude = numeric(values.latitude),
    longitude = numeric(values.longitude);
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180)
    throw new AstronomyInputError("Choose valid coordinates for this location.");
  return {
    values,
    latitude,
    longitude,
    timezone: typeof values.timezone === "string" ? values.timezone : "",
    date: typeof values.date === "string" ? values.date : "",
  };
}

function skyArchive(res: LogResponse) {
  const db = localDatabase();
  if (!db) res.status(503).json({ error: "Enable the local archive to save or browse sky records." });
  return db;
}

export function mountSkyRoutes(app: HttpApp): void {
  app.get("/astronomyDay", (req: { query: unknown }, res: LogResponse) => {
    try {
      const { latitude, longitude, timezone, date } = skyRequest(req.query);
      res.json(calculateAstronomyDay({ latitude, longitude, timezone, date }));
    } catch (error) {
      logError(res, error);
    }
  });
  app.get("/savedAstronomyDays", async (req: { query: unknown }, res: LogResponse) => {
    const db = skyArchive(res);
    if (!db) return;
    try {
      const { values, latitude, longitude, timezone } = skyRequest(req.query);
      const { startDate, endDate } = values;
      if (typeof startDate !== "string" || typeof endDate !== "string") throw new AstronomyInputError("Choose a date range.");
      res.json(await listAstronomyDays(db, { latitude, longitude, timezone, startDate, endDate }));
    } catch (error) {
      logError(res, error);
    }
  });
  app.post("/saveAstronomyDay", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const db = skyArchive(res);
    if (!db) return;
    try {
      const { latitude, longitude, timezone, date } = skyRequest(req.body);
      res.status(201).json(await saveAstronomyDay(db, { latitude, longitude, timezone, date }));
    } catch (error) {
      logError(res, error);
    }
  });
  app.get("/auroraOutlook", async (req: { query: unknown }, res: LogResponse) => {
    try {
      const { latitude, longitude } = skyRequest(req.query);
      const { forecast } = await getAuroraForecast({ latitude, longitude });
      res.json(forecast);
    } catch (error) {
      if (error instanceof AstronomyInputError) {
        logError(res, error);
        return;
      }
      res.status(502).json({ error: "The NOAA aurora outlook is unavailable right now." });
    }
  });
  app.get("/savedAuroraOutlooks", async (req: { query: unknown }, res: LogResponse) => {
    const db = skyArchive(res);
    if (!db) return;
    try {
      const { latitude, longitude, date, timezone } = skyRequest(req.query);
      const { from, to } = astronomyDayBounds(date, timezone);
      res.json(await listAuroraForecasts(db, { latitude, longitude, from: new Date(from).toISOString(), to: new Date(to).toISOString() }));
    } catch (error) {
      logError(res, error);
    }
  });
  app.post("/saveAuroraOutlook", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const db = skyArchive(res);
    if (!db) return;
    try {
      const { latitude, longitude } = skyRequest(req.body);
      res.status(201).json(await captureAuroraForecast(db, { latitude, longitude }));
    } catch (error) {
      if (error instanceof AstronomyInputError) {
        logError(res, error);
        return;
      }
      res.status(502).json({ error: "Could not capture the NOAA outlook in the local archive." });
    }
  });
  app.get("/auroraObservations", async (req: { query: unknown }, res: LogResponse) => {
    const db = skyArchive(res);
    if (!db) return;
    try {
      const { latitude, longitude, timezone, date } = skyRequest(req.query);
      res.json(await listAuroraObservations(db, { latitude, longitude, timezone, date }));
    } catch (error) {
      logError(res, error);
    }
  });
  app.post("/saveAuroraObservation", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const db = skyArchive(res);
    if (!db) return;
    try {
      const { values, latitude, longitude, timezone } = skyRequest(req.body);
      try {
        new Intl.DateTimeFormat("en", { timeZone: timezone });
      } catch {
        throw new AstronomyInputError("Choose a valid time zone.");
      }
      const observedAt = resolveLocalTime(values.localTime, timezone);
      res.status(201).json(
        await saveAuroraObservation(db, {
          id: values.id,
          latitude,
          longitude,
          timezone,
          observedAt,
          sighting: values.sighting,
          notes: values.notes,
          ...(values.brightness !== undefined ? { brightness: values.brightness } : {}),
          ...(values.direction !== undefined ? { direction: values.direction } : {}),
        }),
      );
    } catch (error) {
      logError(res, error);
    }
  });
}
