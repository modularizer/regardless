/** Trail reports and authorized grooming feeds. */
import { configuredGroomingSources, publicGroomingSource, syncGroomingSource } from "../../sports/grooming-connector.js";
import { getGroomingFeedReport, listGroomingFeedReports } from "../../sports/grooming-feed.js";
import { hasSportsPhoto, saveSportsPhoto } from "../../sports/photos.js";
import { SportsReportError, getSportsReport, listSportsReports, saveSportsReport } from "../../sports/store.js";
import { localDatabase } from "../../webcams/archive.js";
import { logError } from "../http-errors.js";
import type { LocalWriteRequest, LogResponse, PhotoRequest, HttpApp } from "../http-types.js";
import { localWrite, sensorId } from "../http.js";
import { readPhotoRequest } from "../photo-request.js";

// Plat parses application/json with its default 100 KiB ceiling. Use a scoped media type for GPX-sized requests.
async function sportsReportBody(req: PhotoRequest): Promise<unknown> {
  const media = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  if (media === "application/json") return req.body;
  if (media !== "application/vnd.regardless.sports+json") throw new SportsReportError("Expected a JSON trail report.", 415);
  const maximum = 896 * 1024;
  if (Number(req.headers["content-length"]) > maximum) throw new SportsReportError("The report is too large.", 413);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const raw of req.iterator({ destroyOnReturn: false })) {
    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array);
    total += chunk.length;
    if (total > maximum) {
      req.resume();
      throw new SportsReportError("The report is too large.", 413);
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks, total).toString("utf8"));
  } catch {
    throw new SportsReportError("Invalid trail report JSON.");
  }
}

export function mountSportsRoutes(app: HttpApp): void {
  app.get("/groomingFeeds", async (_req: unknown, res: LogResponse) => {
    try {
      res.json({ sources: (await configuredGroomingSources()).map(publicGroomingSource) });
    } catch (error) {
      logError(res, error);
    }
  });
  app.get("/groomingFeedReports", async (req: { query: unknown }, res: LogResponse) => {
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to open grooming feed history." });
      return;
    }
    try {
      res.json(await listGroomingFeedReports(db, req.query));
    } catch (error) {
      logError(res, error);
    }
  });
  app.get("/groomingFeedReport/:id", async (req: { params: { id: string } }, res: LogResponse) => {
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to open grooming feed history." });
      return;
    }
    try {
      const report = await getGroomingFeedReport(db, req.params.id);
      if (!report) {
        res.status(404).json({ error: "This feed report was not found." });
        return;
      }
      res.json(report);
    } catch (error) {
      logError(res, error);
    }
  });
  app.post("/syncGroomingFeed", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to sync grooming feeds." });
      return;
    }
    try {
      res.status(201).json(await syncGroomingSource(db, sensorId(req.body)));
    } catch (error) {
      logError(res, error);
    }
  });
  app.get("/sportsReports", async (req: { query: unknown }, res: LogResponse) => {
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to save trail reports." });
      return;
    }
    try {
      res.json(await listSportsReports(db, req.query));
    } catch (error) {
      logError(res, error);
    }
  });
  app.get("/sportsReport/:id", async (req: { params: { id: string } }, res: LogResponse) => {
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to open trail reports." });
      return;
    }
    try {
      const report = await getSportsReport(db, req.params.id);
      if (!report) {
        res.status(404).json({ error: "This trail report was not found." });
        return;
      }
      res.json({ ...report, hasPhoto: await hasSportsPhoto(db, req.params.id) });
    } catch (error) {
      logError(res, error);
    }
  });
  app.post("/saveSportsReport", async (req: PhotoRequest, res: LogResponse) => {
    if (!localWrite(req, res, false)) return;
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to save trail reports." });
      return;
    }
    try {
      res.status(201).json(await saveSportsReport(db, await sportsReportBody(req)));
    } catch (error) {
      logError(res, error);
    }
  });
  app.post("/uploadSportsPhoto", async (req: PhotoRequest, res: LogResponse) => {
    if (!localWrite(req, res, false)) return;
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Enable the local archive to save trail photos." });
      return;
    }
    try {
      const photo = await readPhotoRequest(req);
      res.status(201).json(await saveSportsPhoto(db, sensorId(req.query), photo.bytes, photo.mime));
    } catch (error) {
      logError(res, error);
    }
  });
}
