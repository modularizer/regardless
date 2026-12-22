import { findPublicBeaches, nearestPublicBeach } from "../../marine/nearest-beach.js";
import { readHomeSurfForecast, readSurfScope } from "../../marine/surf.js";
/** Saved ocean forecasts and NOAA gauge readings. */
import { captureMarineForecast, captureNoaaMarine, getMarineCapture, listMarineCaptures } from "../../marine/archive.js";
import { noaaMarineProducts } from "../../marine/providers.js";
import { validDay } from "../../weather/model.js";
import { localDatabase } from "../../webcams/archive.js";
import { logError } from "../http-errors.js";
import type { LocalWriteRequest, LogResponse, HttpApp } from "../http-types.js";
import { localWrite } from "../http.js";

function marineRequest(input: unknown) {
  const data = input && typeof input === "object" && !Array.isArray(input) ? Object.fromEntries(Object.entries(input)) : {};
  const numeric = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v) ? Number(v) : NaN);
  if (data.source === "open-meteo-marine") {
    const latitude = numeric(data.latitude),
      longitude = numeric(data.longitude);
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
    return { source: "open-meteo-marine" as const, latitude, longitude };
  }
  if (data.source === "noaa-coops" && typeof data.station === "string" && /^\d{7}$/.test(data.station)) {
    const product = noaaMarineProducts.find((value) => value === data.product);
    if (!product) return null;
    const date = typeof data.date === "string" && validDay(data.date) ? data.date : undefined;
    return { source: "noaa-coops" as const, station: data.station, product, date };
  }
  return null;
}

export function mountMarineRoutes(app: HttpApp): void {
  app.get("/homeSurfForecast", async (req: {query:unknown},res:LogResponse) => {
    const filter=Object(req.query);
    if(filter.beachName!==undefined){
      try {res.json({beaches:await findPublicBeaches(filter.beachName,filter.beachState)});}
      catch (error) {logError(res,error);}
      return;
    }
    const point=readSurfScope(req.query), db=localDatabase();
    if (!point) { res.status(400).json({error:"Choose valid coastal coordinates and a timezone."}); return; }
    const fromBeach=Object(req.query).nearest==="1";
    try {
      const beach=fromBeach ? await nearestPublicBeach(point) : null;
      if(!db) { res.json({status:"unavailable",days:[],beach}); return; }
      const target=beach ? readSurfScope(beach) : point;
      if(!target) { res.status(503).json({error:"The indexed beach has no usable location."}); return; }
      res.json({...await readHomeSurfForecast(db,target,Object(req.query).details !== "0"),...(beach ? {beach} : {})});
    }
    catch (error) { logError(res,error); }
  });
  app.get("/marineCaptures", async (req: { query: unknown }, res: LogResponse) => {
    const db = localDatabase(),
      q = marineRequest(req.query);
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to see marine records." });
      return;
    }
    if (!q) {
      res.status(400).json({ error: "Enter ocean coordinates or a seven-digit NOAA station ID." });
      return;
    }
    try {
      res.json(await listMarineCaptures(db, q));
    } catch (error) {
      logError(res, error);
    }
  });
  app.get("/marineCapture/:id", async (req: { params: { id: string } }, res: LogResponse) => {
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to see marine records." });
      return;
    }
    if (!/^[a-f0-9-]{36}$/.test(req.params.id)) {
      res.status(400).json({ error: "Invalid capture ID." });
      return;
    }
    try {
      const result = await getMarineCapture(db, req.params.id);
      if (!result) {
        res.status(404).json({ error: "Saved marine reading not found." });
        return;
      }
      res.json(result);
    } catch (error) {
      logError(res, error);
    }
  });
  app.post("/saveMarineCapture", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const db = localDatabase(),
      q = marineRequest(req.body);
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to save marine records." });
      return;
    }
    if (!q || (q.source === "noaa-coops" && !q.date)) {
      res.status(400).json({ error: "Enter ocean coordinates, or a NOAA station and UTC date." });
      return;
    }
    try {
      const result =
        q.source === "open-meteo-marine"
          ? await captureMarineForecast(db, { latitude: q.latitude, longitude: q.longitude, days: 7 })
          : await captureNoaaMarine(db, { station: q.station, product: q.product, date: q.date ?? "" });
      res.status(201).json(result);
    } catch (error) {
      console.error("Marine capture failed", error instanceof Error ? error.message : "unknown");
      res.status(503).json({ error: "Couldn’t save marine data. Check the selected source, station, and archive setup." });
    }
  });
}

