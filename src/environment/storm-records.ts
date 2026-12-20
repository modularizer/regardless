/** Deliberate, bounded imports. A reported hail diameter is not accumulation or a forecast. */
import { createHash, randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { numberOrNull, record, validDay } from "../weather/model.js";
import { validateEnvironment } from "./providers.js";
import type { EnvironmentQuery } from "./providers.js";

const owner = "self-hosted";
const kinds = ["hail-observation", "hail-forecast", "lightning-strike", "tornado-observation"] as const;
type Kind = (typeof kinds)[number];
export interface StormRecord {
  kind: Kind;
  source: string;
  validAt: string;
  issuedAt: string | null;
  latitude: number;
  longitude: number;
  diameterMm: number | null;
  accumulationMm: number | null;
  note: string;
}
const timestamp = (value: unknown): string | null =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
  validDay(value.slice(0, 10)) &&
  Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
export function parseStormRecord(value: unknown, now: Date): StormRecord {
  const r = record(value),
    kind = kinds.find((x) => x === r.kind);
  const validAt = timestamp(r.validAt),
    issuedAt = timestamp(r.issuedAt),
    latitude = numberOrNull(r.latitude),
    longitude = numberOrNull(r.longitude);
  const diameterMm = numberOrNull(r.diameterMm),
    accumulationMm = numberOrNull(r.accumulationMm);
  const note = typeof r.note === "string" ? r.note.trim() : "";
  if (
    !kind ||
    r.permissionConfirmed !== true ||
    !validAt ||
    typeof r.source !== "string" ||
    !r.source.trim() ||
    r.source.length > 120 ||
    note.length > 200 ||
    latitude === null ||
    longitude === null ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 ||
    (kind === "hail-forecast"
      ? !issuedAt || issuedAt > validAt || Date.parse(issuedAt) > +now
      : r.issuedAt != null || Date.parse(validAt) > +now) ||
    (r.diameterMm != null && (diameterMm === null || diameterMm < 0 || diameterMm > 500)) ||
    (r.accumulationMm != null && (accumulationMm === null || accumulationMm < 0 || accumulationMm > 3000)) ||
    (kind.startsWith("hail") ? diameterMm === null && accumulationMm === null : diameterMm !== null || accumulationMm !== null)
  ) {
    throw new Error(
      "Invalid record: confirm permission and provide valid UTC timestamps, source, coordinates and hail fields when applicable",
    );
  }
  return { kind, source: r.source.trim(), validAt, issuedAt, latitude, longitude, diameterMm, accumulationMm, note };
}
export async function saveStormRecord(db: Database, report: StormRecord): Promise<boolean> {
  const id = randomUUID(),
    digest = createHash("sha256").update(JSON.stringify(report)).digest("hex"),
    now = new Date().toISOString();
  return db.transaction(async (client) => {
    const result = await client.query(
      `INSERT INTO storm_observations(id,owner_id,source,kind,valid_at,issued_at,recorded_at,latitude,longitude,diameter_mm,accumulation_mm,note,digest)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(owner_id,digest) DO NOTHING RETURNING id`,
      [
        id,
        owner,
        report.source,
        report.kind,
        report.validAt,
        report.issuedAt,
        now,
        report.latitude,
        report.longitude,
        report.diameterMm,
        report.accumulationMm,
        report.note,
        digest,
      ],
    );
    if (!result.rowCount) return false;
    await appendEvent(client, {
      id: randomUUID(),
      type: "storm.recorded",
      version: 1,
      aggregateId: id,
      aggregateSequence: 1,
      scope: { ownerId: owner },
      correlationId: id,
      recordedAt: now,
      occurredAt: now,
      payload: { id, kind: report.kind },
    });
    return true;
  });
}
export async function localStormDay(db: Database, input: EnvironmentQuery) {
  const q = validateEnvironment(input);
  const r = await db.pool.query<{
    id: string;
    kind: Kind;
    source: string;
    valid_at: Date;
    issued_at: Date | null;
    latitude: number;
    longitude: number;
    diameter_mm: number | null;
    accumulation_mm: number | null;
    note: string;
    kind_count: string;
  }>(
    `WITH nearby AS (
      SELECT id::text,kind,source,valid_at,issued_at,latitude,longitude,diameter_mm,accumulation_mm,note,
        count(*) OVER (PARTITION BY kind)::text AS kind_count,
        row_number() OVER (PARTITION BY kind ORDER BY valid_at DESC,id) AS recent
      FROM storm_observations
      WHERE owner_id=$1 AND valid_at >= ($2::date::timestamp AT TIME ZONE $3)
        AND valid_at < (($2::date+1)::timestamp AT TIME ZONE $3)
        AND sin(radians(latitude - $4::double precision)/2)^2+cos(radians(latitude))*cos(radians($4::double precision))
          *sin(radians(longitude-$5::double precision)/2)^2<=sin(100.0/12742.0)^2
    ) SELECT id,kind,source,valid_at,issued_at,latitude,longitude,diameter_mm,accumulation_mm,note,kind_count
      FROM nearby WHERE recent<=150 ORDER BY valid_at DESC,id`,
    [owner, q.date, q.timezone, q.latitude, q.longitude],
  );
  return r.rows.map((x) => ({
    id: x.id,
    kind: x.kind,
    source: x.source,
    time: x.valid_at.toISOString(),
    issuedAt: x.issued_at?.toISOString() ?? null,
    latitude: x.latitude,
    longitude: x.longitude,
    diameterMm: x.diameter_mm,
    accumulationMm: x.accumulation_mm,
    details: x.note,
    count: Number(x.kind_count),
  }));
}
