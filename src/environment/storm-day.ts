/** Public report feeds and owner-supplied records are separate counts, not merged events. */
import type { Database } from "../storage/database.js";
import { stormView } from "./live-views.js";
import { dateInZone } from "../weather/model.js";
import { replayEnvironment, saveEnvironment } from "./archive.js";
import { captureHail, captureTornado } from "./hail.js";
import { captureLightning } from "./lightning.js";
import { validateEnvironment } from "./providers.js";
import type { EnvironmentalCapture, EnvironmentQuery } from "./providers.js";
import { localStormDay } from "./storm-records.js";

export function stormDay(input: EnvironmentQuery, db?: Database) {
  return stormView(input, db ? (q, source) => replayEnvironment(db, q, source) : undefined, db ? (q) => localStormDay(db, q) : undefined);
}
export async function collectStorms(db: Database, location: Pick<EnvironmentQuery, "latitude" | "longitude">) {
  const q = validateEnvironment({ ...location, date: dateInZone(new Date(), "UTC"), timezone: "UTC" });
  const write = (capture: EnvironmentalCapture | null) => (capture ? saveEnvironment(db, q, capture) : Promise.resolve(false));
  return Promise.allSettled([captureHail(q).then(write), captureTornado(q).then(write), captureLightning(q).then(write)]);
}
