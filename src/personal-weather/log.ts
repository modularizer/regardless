import { personalOwner } from "../storage/personal-scope.js";
import { randomUUID } from "node:crypto";
import { locationKey } from "../archive/snapshots.js";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import { resolveWardrobe } from "./wardrobe.js";
import { resolveCustomMetrics } from "./custom-metrics.js";
import { checkWeatherCaptureTime, checkWeatherRetry, parseEntry, parseWeatherDay, weatherEntryResult, WeatherLogError, type EntryRow as Row } from "./log-domain.js";
export { parseEntry, resolveLocalTime, WeatherLogError } from "./log-domain.js";

/** Persist a single profile's entry, optionally inside a caller-managed atomic batch. */
export async function savePersonalWeather(db: Database, input: unknown, transactionClient?: DatabaseClient) {
  const owner = personalOwner();
  const entry = parseEntry(input);
  const persist = async (client: DatabaseClient) => {
    // Serializes a double tap or retry, without treating a different report as the same entry.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":personal-weather:" + entry.id]);
    const existing = (await client.query<Row>("SELECT * FROM personal_weather_entries WHERE owner_id=$1 AND id=$2", [owner, entry.id]))
      .rows[0];
    if (existing) {
      checkWeatherRetry(existing, entry);
      return weatherEntryResult(existing);
    }
    const now = new Date();
    checkWeatherCaptureTime(entry, now);
    const wardrobe = await resolveWardrobe(client, entry.wardrobe);
    const customMetrics = await resolveCustomMetrics(client, entry.customMetrics);
    return weatherEntryResult(await insertResolvedWeather(client, owner, {
      id: entry.id, latitude: entry.latitude, longitude: entry.longitude, timezone: entry.timezone,
      kind: entry.kind, valid_at: new Date(entry.validAt), recorded_at: now,
      notes: entry.notes, activity: entry.activity, clothing: entry.clothing, comfort: entry.comfort,
      measurements: entry.measurements, wardrobe, custom_metrics: customMetrics, marine: entry.marine, lake_ice: entry.lakeIce,
      hair_length: entry.hairLength, facial_hair: entry.facialHair, layers_kept_on: entry.layersKeptOn,
      layers_taken_off: entry.layersTakenOff, layers_added: entry.layersAdded,
    }));
  };
  return transactionClient ? persist(transactionClient) : db.transaction(persist);
}

/** Shared hosted write path for validated new entries and validated replicas. */
export async function insertResolvedWeather(client: DatabaseClient, owner: string, row: Row): Promise<Row> {
    const { rows } = await client.query<Row>(
      `INSERT INTO personal_weather_entries
      (id,owner_id,kind,location_key,latitude,longitude,timezone,valid_at,recorded_at,notes,measurements,clothing,comfort,layers_kept_on,layers_taken_off,layers_added,activity,wardrobe,hair_length,facial_hair,marine,lake_ice,custom_metrics)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20,$21::jsonb,$22::jsonb,$23::jsonb) ON CONFLICT (id) DO NOTHING RETURNING *`,
      [
        row.id,
        owner,
        row.kind,
        locationKey(row),
        row.latitude,
        row.longitude,
        row.timezone,
        row.valid_at,
        row.recorded_at,
        row.notes,
        JSON.stringify(row.measurements),
        row.clothing,
        row.comfort,
        row.layers_kept_on,
        row.layers_taken_off,
        row.layers_added,
        row.activity,
        JSON.stringify(row.wardrobe),
        row.hair_length,
        row.facial_hair,
        JSON.stringify(row.marine),
        JSON.stringify(row.lake_ice),
        JSON.stringify(row.custom_metrics),
      ],
    );
    const saved = rows[0];
    if (!saved) throw new WeatherLogError("Couldn’t save that entry ID.", 409);
    await appendEvent(client, {
      id: randomUUID(),
      type: "personalWeather.recorded",
      version: 1,
      aggregateId: row.id,
      aggregateSequence: 1,
      scope: { ownerId: owner },
      correlationId: row.id,
      occurredAt: row.recorded_at.toISOString(),
      recordedAt: new Date().toISOString(),
      payload: { entryId: row.id, kind: row.kind },
    });
    return saved;
}

export async function personalWeatherDay(db: Database, input: unknown) {
  const owner = personalOwner();
  const coordinates = parseWeatherDay(input);
  const { date } = coordinates;
  const { rows } = await db.pool.query<Row>(
    `SELECT * FROM personal_weather_entries WHERE owner_id=$1 AND location_key=$2
    AND valid_at >= ($3::date::timestamp AT TIME ZONE $4)
    AND valid_at < (($3::date+1)::timestamp AT TIME ZONE $4)
    ORDER BY valid_at DESC, recorded_at DESC,id LIMIT 101`,
    [owner, locationKey(coordinates), date, coordinates.timezone],
  );
  return { entries: rows.slice(0, 100).map(weatherEntryResult), truncated: rows.length > 100 };
}
