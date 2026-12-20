/** Observed USGS catalog events, separately from weather forecasts. */
import type { Database } from "../storage/database.js";
import { quakeView } from "./live-views.js";
import { dateInZone } from "../weather/model.js";
import { replayEnvironment, saveEnvironment } from "./archive.js";
import { captureEarthquakes } from "./earthquakes.js";
import { validateEnvironment } from "./providers.js";
import type { EnvironmentQuery } from "./providers.js";

export function quakeDay(input: EnvironmentQuery, db?: Database) {
  return quakeView(input, db ? (q, source) => replayEnvironment(db, q, source) : undefined);
}
export async function collectQuakes(db: Database, place: Pick<EnvironmentQuery, "latitude" | "longitude">) {
  const q = validateEnvironment({ ...place, date: dateInZone(new Date(), "UTC"), timezone: "UTC" });
  return Promise.allSettled([captureEarthquakes(q).then((x) => (x ? saveEnvironment(db, q, x) : false))]);
}
