/** Surface/weather-station measurements are collected separately from the weather model. */
import type { Database } from "../storage/database.js";
import { surfaceView } from "./live-views.js";
import { dateInZone } from "../weather/model.js";
import { replayEnvironment, saveEnvironment } from "./archive.js";
import { captureFog } from "./fog.js";
import { validateEnvironment } from "./providers.js";
import type { EnvironmentalCapture, EnvironmentQuery } from "./providers.js";
import { captureRiver } from "./river.js";
import { captureSnow } from "./snow.js";

export function surfaceDay(input: EnvironmentQuery, db?: Database) {
  return surfaceView(input, db ? (q, source) => replayEnvironment(db, q, source) : undefined);
}
export async function collectSurface(db: Database, location: Pick<EnvironmentQuery, "latitude" | "longitude">) {
  const q = validateEnvironment({ ...location, date: dateInZone(new Date(), "UTC"), timezone: "UTC" });
  const write = (capture: EnvironmentalCapture | null) => (capture ? saveEnvironment(db, q, capture) : Promise.resolve(false));
  return Promise.allSettled([captureSnow(q, 4).then(write), captureRiver(q).then(write), captureFog(q).then(write)]);
}
