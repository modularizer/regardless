/** Historical archival weather polygons and separately authorized local notices. */
import type { Database } from "../storage/database.js";
import { alertView } from "./live-views.js";
import { dateInZone } from "../weather/model.js";
import { localNotices } from "./alert-records.js";
import { captureAlerts } from "./alerts.js";
import { replayEnvironment, saveEnvironment } from "./archive.js";
import { validateEnvironment } from "./providers.js";
import type { EnvironmentQuery } from "./providers.js";

export function alertDay(input: EnvironmentQuery, db?: Database) {
  return alertView(input, db ? (q, source) => replayEnvironment(db, q, source) : undefined, db ? (q) => localNotices(db, q) : undefined);
}
export async function collectAlerts(db: Database, location: Pick<EnvironmentQuery, "latitude" | "longitude">) {
  const q = validateEnvironment({ ...location, date: dateInZone(new Date(), "UTC"), timezone: "UTC" });
  return Promise.allSettled([captureAlerts(q).then((x) => (x ? saveEnvironment(db, q, x) : false))]);
}
