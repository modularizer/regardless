/** Append-only owner archive; a repeated read of the cache is not a new upstream retrieval. */
import { createHash, randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { decodePayload, encodePayload } from "../storage/payload-codec.js";
import {
  getMarineForecast,
  getNoaaMarineSeries,
  noaaMarineProducts,
  parseMarineForecast,
  parseNoaaMarine,
  type MarineSeries,
  type NoaaMarineProduct,
} from "./providers.js";

const ownerId = "self-hosted";
type MarineQuery = Parameters<typeof getMarineForecast>[0];
type NoaaQuery = Parameters<typeof getNoaaMarineSeries>[0];
type ProviderResult = Awaited<ReturnType<typeof getMarineForecast>>;
type MarineArchiveQuery = ({ source: "open-meteo-marine" } & MarineQuery) | ({ source: "noaa-coops" } & NoaaQuery);
type ListQuery =
  | { source: "open-meteo-marine"; latitude: number; longitude: number }
  | { source: "noaa-coops"; station: string; product?: NoaaMarineProduct };
type Provenance = Pick<MarineSeries, "location" | "requestedLocation" | "station" | "datum">;
type Row = {
  id: string;
  source: MarineSeries["source"];
  product: MarineSeries["product"];
  kind: MarineSeries["kind"];
  sha256: string;
  retrieved_at: Date;
  issued_at: Date | null;
  first_valid_at: Date;
  last_valid_at: Date;
  query: MarineArchiveQuery;
  provenance: Provenance;
  normalization_version: number;
};
const cols =
  "id, source, product, kind, sha256, retrieved_at, issued_at, first_valid_at, last_valid_at, query, provenance, normalization_version";
const qualifiedCols = cols
  .split(", ")
  .map((column) => "r." + column)
  .join(", ");

function placeKey(query: ListQuery) {
  if (query.source === "noaa-coops" && /^\d{7}$/.test(query.station)) return query.station;
  if (
    query.source === "open-meteo-marine" &&
    Number.isFinite(query.latitude) &&
    Number.isFinite(query.longitude) &&
    Math.abs(query.latitude) <= 90 &&
    Math.abs(query.longitude) <= 180
  ) {
    return [query.latitude, query.longitude].map((v) => (Math.round(v * 10000) / 10000).toFixed(4)).join(",");
  }
  throw new Error("Choose valid marine coordinates or a seven-digit NOAA station ID.");
}

function fromRow(row: Row) {
  return {
    id: row.id,
    source: row.source,
    product: row.product,
    kind: row.kind,
    sourceSha256: row.sha256,
    normalizationVersion: row.normalization_version,
    retrievedAt: row.retrieved_at.toISOString(),
    issuedAt: row.issued_at?.toISOString() ?? null,
    firstValidAt: row.first_valid_at.toISOString(),
    lastValidAt: row.last_valid_at.toISOString(),
    query: row.query,
    ...row.provenance,
  };
}

async function saveMarineCapture(db: Database, q: MarineArchiveQuery, { series, capture }: ProviderResult) {
  const { source, product, kind, retrievedAt, issuedAt, location, requestedLocation, station, datum, readings } = series;
  const first = readings[0]?.validAt,
    last = readings.at(-1)?.validAt;
  if (!first || !last || source !== q.source || (q.source === "noaa-coops" && product !== q.product))
    throw new Error("Invalid marine capture.");
  const key = placeKey(q);
  const provenance = { location, requestedLocation, station, datum };
  const { sha256, normalizationVersion } = capture;
  const body = await encodePayload(capture.body);
  const id = await db.transaction(async (client) => {
    await client.query(
      `INSERT INTO marine_capture_payloads(source,sha256,body,body_gzip)
      VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [source, sha256, body.text, body.gzip],
    );
    const id = randomUUID();
    const result = await client.query<{ id: string }>(
      `INSERT INTO marine_capture_receipts
      (id,owner_id,source,sha256,place_key,product,kind,query,retrieved_at,issued_at,first_valid_at,last_valid_at,normalization_version,provenance)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14::jsonb)
      ON CONFLICT DO NOTHING RETURNING id`,
      [
        id,
        ownerId,
        source,
        sha256,
        key,
        product,
        kind,
        JSON.stringify(q),
        retrievedAt,
        issuedAt,
        first,
        last,
        normalizationVersion,
        JSON.stringify(provenance),
      ],
    );
    if (result.rows[0]) {
      const now = new Date().toISOString();
      await appendEvent(client, {
        id: randomUUID(),
        type: "marine.capture.recorded",
        version: 1,
        aggregateId: id,
        aggregateSequence: 1,
        scope: { ownerId },
        correlationId: id,
        occurredAt: retrievedAt,
        recordedAt: now,
        payload: { source, product, captureId: id },
      });
      return id;
    }
    const existing = (
      await client.query<{ id: string }>(
        `SELECT id FROM marine_capture_receipts
      WHERE owner_id=$1 AND source=$2 AND place_key=$3 AND product=$4 AND query=$5::jsonb AND retrieved_at=$6 AND sha256=$7`,
        [ownerId, source, key, product, JSON.stringify(q), retrievedAt, sha256],
      )
    ).rows[0];
    if (!existing) throw new Error("Could not record marine retrieval.");
    return existing.id;
  });
  return { id, series, sourceSha256: sha256 };
}

export async function captureMarineForecast(db: Database, q: MarineQuery, read?: Parameters<typeof getMarineForecast>[1]) {
  const key = placeKey({ ...q, source: "open-meteo-marine" });
  const [latitude, longitude] = key.split(",").map(Number);
  if (latitude === undefined || longitude === undefined) throw new Error("Invalid marine place.");
  const query = { latitude, longitude, days: q.days ?? 7 };
  return saveMarineCapture(db, { source: "open-meteo-marine", ...query }, await getMarineForecast(query, read));
}

export async function captureNoaaMarine(db: Database, q: NoaaQuery, read?: Parameters<typeof getNoaaMarineSeries>[1]) {
  const query = { station: q.station, product: q.product, date: q.date };
  return saveMarineCapture(db, { source: "noaa-coops", ...query }, await getNoaaMarineSeries(query, read));
}

export async function listMarineCaptures(db: Database, q: ListQuery) {
  const product = q.source === "noaa-coops" ? q.product : undefined;
  if (product !== undefined && !noaaMarineProducts.includes(product)) throw new Error("Unsupported NOAA marine product.");
  const { rows } = await db.pool.query<Row>(
    `SELECT ${cols} FROM marine_capture_receipts
    WHERE owner_id=$1 AND source=$2 AND place_key=$3 AND ($4::text IS NULL OR product=$4)
    ORDER BY retrieved_at DESC,id DESC LIMIT 101`,
    [ownerId, q.source, placeKey(q), product ?? null],
  );
  return { captures: rows.slice(0, 100).map(fromRow), truncated: rows.length > 100 };
}

export async function getMarineCapture(db: Database, id: string) {
  if (typeof id !== "string" || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(id))
    throw new Error("Invalid marine capture ID.");
  const row = (
    await db.pool.query<Row & { body: string | null; body_gzip: Buffer | null }>(
      `
    SELECT ${qualifiedCols}, p.body, p.body_gzip FROM marine_capture_receipts r
    JOIN marine_capture_payloads p USING(source, sha256) WHERE r.owner_id=$1 AND r.id=$2`,
      [ownerId, id],
    )
  ).rows[0];
  if (!row) return null;
  if (row.normalization_version !== 1) throw new Error("Unsupported saved marine normalization version.");
  const receipt = fromRow(row),
    body = await decodePayload(row.body, row.body_gzip);
  if (createHash("sha256").update(body).digest("hex") !== row.sha256) throw new Error("Saved marine payload failed its checksum.");
  const reply = { body, retrievedAt: receipt.retrievedAt };
  const q = row.query;
  const meta = {
    id: row.provenance.station?.id,
    name: row.provenance.station?.name,
    lat: row.provenance.location.latitude,
    lon: row.provenance.location.longitude,
  };
  const { series } =
    q.source === "open-meteo-marine"
      ? await parseMarineForecast(reply, { latitude: q.latitude, longitude: q.longitude })
      : await parseNoaaMarine(reply, q, meta);
  return { id: receipt.id, series, sourceSha256: receipt.sourceSha256 };
}
