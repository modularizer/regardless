/** PostgreSQL adapter for current-hour observations and immutable forecast history. */
import type { Database } from "../storage/database.js";
import { decodePayload } from "../storage/payload-codec.js";
import { locationKey } from "../archive/snapshots.js";
import { personalWeatherDay } from "../personal-weather/log.js";
import type { WeeklyPayload } from "./weekly-forecast-domain.js";
import { currentForecastHistoryWith, type CurrentPlace, type CurrentReaders } from "./current-forecast-domain.js";

export { CurrentForecastHistoryError } from "./current-forecast-domain.js";
export type { CurrentMeasurement } from "./current-forecast-domain.js";

async function readCurrentSaved(db: Database, place: CurrentPlace, first: Date, last: Date, asOf: Date) {
  const { rows } = await db.pool.query<{
    id: string; source_id: WeeklyPayload["family"]; retrieved_at: Date; raw_payload: string | null; raw_payload_gzip: Buffer | null;
  }>(
    `SELECT id,source_id,retrieved_at,raw_payload,raw_payload_gzip
     FROM archived_forecast_versions('self-hosted',$1,$3,$2,$4,NULL,8) ORDER BY retrieved_at,id`,
    [locationKey(place), last, first, asOf],
  );
  const snapshots: WeeklyPayload[] = [];
  let unreadable = 0;
  for (const row of rows) {
    try {
      snapshots.push({ family: row.source_id, body: await decodePayload(row.raw_payload,row.raw_payload_gzip),
        retrievedAt: row.retrieved_at.toISOString(), captureId: row.id });
    } catch { unreadable++; }
  }
  return { snapshots, unreadable };
}

export function currentForecastHistory(
  db: Database | null,
  input: unknown,
  now = new Date(),
  readers: { station?: CurrentReaders["station"]; saved?: typeof readCurrentSaved } = {},
) {
  return currentForecastHistoryWith(input, now, {
    ...(readers.station ? { station: readers.station } : {}),
    ...(db ? {
      personal: input => personalWeatherDay(db, input),
      saved: (place, first, last, asOf) => (readers.saved ?? readCurrentSaved)(db, place, first, last, asOf),
    } : {}),
  });
}
