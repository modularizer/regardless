/** PostgreSQL reader for the shared week-evolution analysis. */
import { locationKey } from "../archive/snapshots.js";
import { decodePayload } from "../storage/payload-codec.js";
import type { Database } from "../storage/database.js";
import {
  readLiveModel, readLiveNws, weeklyForecastEvolutionWith,
  type DetailRequest, type WeeklyPayload, type WeeklyReaders as SharedReaders,
} from "./weekly-forecast-domain.js";

export { parseWeeklyLocation, WeeklyForecastEvolutionError } from "../weather/location-query.js";
export type { Location } from "../weather/location-query.js";
export type { WeeklyPayload, WeeklySource } from "./weekly-forecast-domain.js";
import type { Location } from "../weather/location-query.js";
type Family = WeeklyPayload["family"];
const maxSnapshotsPerSource = 8;

export interface WeeklyReaders extends Omit<SharedReaders, "saved"> {
  saved(db: Database, location: Location, first: Date, last: Date, asOf: Date): Promise<{ snapshots: WeeklyPayload[]; unreadable: number }>;
}
export async function readWeeklySaved(db: Database, location: Location, first: Date, last: Date, asOf: Date) {
  // Immutable version rows only. Health/retry receipts are deliberately not treated as new forecasts.
  const { rows } = await db.pool.query<{
    id: string;
    source_id: Family;
    retrieved_at: Date;
    raw_payload: string | null;
    raw_payload_gzip: Buffer | null;
  }>(
    `SELECT id,source_id,retrieved_at,raw_payload,raw_payload_gzip
     FROM archived_forecast_versions('self-hosted',$1,$2,$3,$4,$4::timestamptz - INTERVAL '14 days',$5)
     ORDER BY retrieved_at,id`,
    [locationKey(location), first, last, asOf, maxSnapshotsPerSource],
  );
  const snapshots: WeeklyPayload[] = [];
  let unreadable = 0;
  for (const row of rows) {
    try {
      snapshots.push({
        family: row.source_id,
        captureId: row.id,
        retrievedAt: row.retrieved_at.toISOString(),
        body: await decodePayload(row.raw_payload, row.raw_payload_gzip),
      });
    } catch {
      unreadable++;
    }
  }
  return { snapshots, unreadable };
}

export const defaultWeeklyReaders: WeeklyReaders = { liveModel: readLiveModel, liveNws: readLiveNws, saved: readWeeklySaved };

export function weeklyForecastEvolution(
  db: Database | null, input: unknown, now = new Date(), readers = defaultWeeklyReaders, count: 7 | 10 = 7, detail?: DetailRequest,
) {
  return weeklyForecastEvolutionWith(input, now, {
    liveModel: readers.liveModel, liveNws: readers.liveNws,
    ...(db ? { saved: (location, first, last, asOf) => readers.saved(db, location, first, last, asOf) } : {}),
  }, count, detail);
}
