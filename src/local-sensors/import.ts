/** Provider-neutral sensor records. No network I/O, credentials, scripts or URLs in input. */
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
export class SensorImportError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
const bounds = {
  temperatureC: [-120, 100],
  humidityPct: [0, 100],
  pressureHpa: [0, 2000],
  precipitationMm: [0, 5000],
  windSpeedKmh: [0, 600],
  soilMoisturePct: [0, 100],
  co2Ppm: [0, 100000],
  pm25UgM3: [0, 10000],
} as const;
type SensorKey = keyof typeof bounds;
type Values = Partial<Record<SensorKey, number>>;
export const idPattern = /^[a-z0-9][a-z0-9-]{0,47}$/;
function obj(input: unknown, keys: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !keys.includes(key)))
    throw new SensorImportError("Unknown or malformed sensor fields.");
  return input as Record<string, unknown>;
}
export function parseSensorImport(input: unknown, now = Date.now()) {
  const r = obj(input, ["sourceId", "label", "placement", "readings"]);
  const { sourceId, label, placement } = r;
  if (typeof sourceId !== "string" || !idPattern.test(sourceId))
    throw new SensorImportError("Use a short lowercase source ID with letters, numbers or hyphens.");
  if (typeof label !== "string" || !label.trim() || label.length > 100 || /[\x00-\x1f]/.test(label))
    throw new SensorImportError("Use a label of up to 100 characters.");
  if (placement !== "indoor" && placement !== "outdoor") throw new SensorImportError("Choose indoor or outdoor.");
  if (!Array.isArray(r.readings) || r.readings.length < 1 || r.readings.length > 250)
    throw new SensorImportError("Import 1–250 readings at a time.");
  const seen = new Set<string>();
  const readings = r.readings.map((item) => {
    const row = obj(item, ["observedAt", ...Object.keys(bounds)]);
    const time = row.observedAt;
    if (
      typeof time !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(time) ||
      time.slice(0, 4) < "1900" ||
      !Number.isFinite(Date.parse(time)) ||
      Date.parse(time) > now + 60000
    )
      throw new SensorImportError("Use a real UTC observation time, not a future reading.");
    const observedAt = new Date(time).toISOString();
    if (observedAt.slice(0, 19) !== time.slice(0, 19) || seen.has(observedAt))
      throw new SensorImportError("Use one reading per valid UTC time in this import.");
    seen.add(observedAt);
    const values: Values = {};
    for (const key of Object.keys(bounds) as SensorKey[]) {
      if (!Object.hasOwn(row, key)) continue;
      const value = row[key],
        [min, max] = bounds[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
        throw new SensorImportError("A sensor value is outside the supported range.");
      values[key] = value === 0 ? 0 : value;
    }
    if (!Object.keys(values).length) throw new SensorImportError("Each reading needs a measurement.");
    return { observedAt, values };
  });
  return { id: sourceId, label: label.trim(), placement, readings };
}

export async function importLocalSensor(db: Database, input: unknown) {
  const batch = parseSensorImport(input);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["local-sensor:" + batch.id]);
    await client.query("INSERT INTO local_sensor_sources(id,label,placement) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [
      batch.id,
      batch.label,
      batch.placement,
    ]);
    const source = (
      await client.query<{ id: string; label: string; placement: string }>(
        "SELECT id,label,placement FROM local_sensor_sources WHERE id=$1",
        [batch.id],
      )
    ).rows[0];
    if (!source || source.label !== batch.label || source.placement !== batch.placement)
      throw new SensorImportError("That source ID is already registered with a different label or placement.", 409);
    let inserted = 0;
    for (const row of batch.readings) {
      const encoded = JSON.stringify(row.values);
      const r = await client.query(
        "INSERT INTO local_sensor_readings(source_id,observed_at,values_json) VALUES ($1,$2,$3::jsonb) ON CONFLICT DO NOTHING",
        [batch.id, row.observedAt, encoded],
      );
      if (r.rowCount) inserted++;
      else {
        const same = await client.query(
          "SELECT 1 FROM local_sensor_readings WHERE source_id=$1 AND observed_at=$2 AND values_json=$3::jsonb",
          [batch.id, row.observedAt, encoded],
        );
        if (!same.rows.length)
          throw new SensorImportError("A different reading is already stored at that time. Nothing from this import was saved.", 409);
      }
    }
    if (inserted > 0) {
      const id = randomUUID(),
        at = new Date().toISOString();
      await appendEvent(client, {
        id,
        type: "localSensor.imported",
        version: 1,
        aggregateId: id,
        aggregateSequence: 1,
        scope: { ownerId: "self-hosted" },
        correlationId: id,
        occurredAt: at,
        recordedAt: at,
        payload: { sourceId: batch.id, count: inserted },
      });
    }
    return { source, inserted, duplicates: batch.readings.length - inserted };
  });
}
export async function listLocalSensors(db: Database) {
  return (
    await db.pool.query<{ id: string; label: string; placement: string }>(
      "SELECT id,label,placement FROM local_sensor_sources ORDER BY label,id LIMIT 200",
    )
  ).rows;
}
export async function localSensorHistory(db: Database, id: unknown) {
  if (typeof id !== "string" || !idPattern.test(id)) throw new SensorImportError("Unknown sensor ID.");
  const r = await db.pool.query<{ observed_at: Date; received_at: Date; values_json: Values }>(
    "SELECT observed_at,received_at,values_json FROM local_sensor_readings WHERE source_id=$1 ORDER BY observed_at DESC LIMIT 100",
    [id],
  );
  return r.rows.map((row) => ({
    observedAt: row.observed_at.toISOString(),
    receivedAt: row.received_at.toISOString(),
    ...row.values_json,
  }));
}
