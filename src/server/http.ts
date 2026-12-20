/** Shared guards and JSON helpers for routes backed by the local archive. */
import type { Database } from "../storage/database.js";
import { localDatabase } from "../webcams/archive.js";
import { sensorError } from "./http-errors.js";
import type { LocalWriteRequest, LogResponse, HttpApp } from "./http-types.js";

export function localWrite(req: LocalWriteRequest, res: LogResponse, json = true) {
  const { host, origin } = req.headers;
  if (req.headers["x-regardless-local"] !== "1" || (origin !== undefined && origin !== `http://${host}` && origin !== `https://${host}`)) {
    res.status(403).json({ error: "Only the local dashboard can use this action." });
    return false;
  }
  if (json && req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    res.status(415).json({ error: "Expected JSON." });
    return false;
  }
  return true;
}
export function sensorDb(res: LogResponse) {
  const db = localDatabase();
  if (!db) res.status(503).json({ error: "Enable the local archive before setting up sensors." });
  return db;
}
export function sensorId(input: unknown): unknown {
  return input !== null && typeof input === "object" && "id" in input ? input.id : undefined;
}
export function sensorPost(app: HttpApp, name: string, operation: (db: Database, input: unknown) => Promise<unknown>, code = 200) {
  app.post("/" + name, async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const db = sensorDb(res);
    if (!db) return;
    try {
      res.status(code).json(await operation(db, req.body));
    } catch (error) {
      sensorError(res, error);
    }
  });
}
export function sensorGet(app: HttpApp, name: string, operation: (db: Database, query: unknown) => Promise<unknown>) {
  app.get("/" + name, async (req: { query: unknown }, res: LogResponse) => {
    const db = sensorDb(res);
    if (!db) return;
    try {
      res.json(await operation(db, req.query));
    } catch (error) {
      sensorError(res, error);
    }
  });
}
