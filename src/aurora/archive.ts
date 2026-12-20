/** Save each real NOAA retrieval once, globally. Evaluate historical grids without refetching or storing viewing locations. */
import { randomUUID } from "node:crypto";
import type { Database } from "../storage/database.js";
import { encodePayload } from "../storage/payload-codec.js";
import { appendEvent } from "../events/postgres.js";
import {
  auroraCell,
  auroraForecast,
  auroraTime,
  AuroraError,
  getAuroraForecast,
  type AuroraForecast,
  type AuroraPoint,
  type AuroraRead,
} from "./provider.js";

export interface ArchivedAuroraForecast {
  id: string;
  forecast: AuroraForecast;
}
export async function captureAuroraForecast(db: Database, point: AuroraPoint, read?: AuroraRead): Promise<ArchivedAuroraForecast> {
  const { forecast, capture } = await getAuroraForecast(point, read);
  const { text, gzip } = await encodePayload(capture.body);
  const id = await db.transaction(async (client) => {
    await client.query(
      `INSERT INTO aurora_forecast_payloads(sha256,body,body_gzip,grid,observed_input_at,valid_at)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
      [capture.sha256, text, gzip, Buffer.from(capture.grid), forecast.observedInputAt, forecast.validAt],
    );
    const receiptId = randomUUID();
    const { rows } = await client.query<{ id: string; received_at: Date }>(
      `INSERT INTO aurora_forecast_receipts(id,sha256,retrieved_at)
      VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id,received_at`,
      [receiptId, capture.sha256, forecast.retrievedAt],
    );
    const receipt = rows[0];
    if (!receipt) {
      const { rows } = await client.query<{ id: string }>(`SELECT id FROM aurora_forecast_receipts WHERE sha256=$1 AND retrieved_at=$2`, [
        capture.sha256,
        forecast.retrievedAt,
      ]);
      if (!rows[0]) throw new Error("Aurora receipt missing.");
      return rows[0].id;
    }
    await appendEvent(client, {
      id: randomUUID(),
      type: "aurora.forecast.recorded",
      version: 1,
      aggregateId: receiptId,
      aggregateSequence: 1,
      scope: { ownerId: "self-hosted" },
      correlationId: receiptId,
      occurredAt: forecast.retrievedAt,
      recordedAt: receipt.received_at.toISOString(),
      payload: { forecastId: receiptId, source: forecast.source },
    });
    return receiptId;
  });
  return { id, forecast };
}
type Query = AuroraPoint & { from?: string; to?: string; retrievedFrom?: string; retrievedTo?: string };
type Row = { id: string; overhead: number; observed_input_at: Date; valid_at: Date; retrieved_at: Date };
export async function listAuroraForecasts(db: Database, q: Query): Promise<{ forecasts: ArchivedAuroraForecast[]; truncated: boolean }> {
  const { cell, index } = auroraCell(q);
  const bound = (x: unknown) => (x === undefined ? null : auroraTime(x));
  const from = bound(q.from),
    to = bound(q.to),
    retrievedFrom = bound(q.retrievedFrom),
    retrievedTo = bound(q.retrievedTo);
  if ((from && to && from >= to) || (retrievedFrom && retrievedTo && retrievedFrom >= retrievedTo))
    throw new AuroraError("The end of a time range must follow its start.");
  const { rows } = await db.pool.query<Row>(
    `SELECT r.id,p.observed_input_at,p.valid_at,r.retrieved_at,get_byte(p.grid,$1) AS overhead
    FROM aurora_forecast_receipts r JOIN aurora_forecast_payloads p USING(sha256)
    WHERE ($2::timestamptz IS NULL OR p.valid_at >= $2) AND ($3::timestamptz IS NULL OR p.valid_at < $3)
    AND ($4::timestamptz IS NULL OR r.retrieved_at >= $4) AND ($5::timestamptz IS NULL OR r.retrieved_at < $5)
    ORDER BY r.retrieved_at DESC,p.valid_at DESC,r.id LIMIT 101`,
    [index, from, to, retrievedFrom, retrievedTo],
  );
  return {
    forecasts: rows.slice(0, 100).map((r) => ({
      id: r.id,
      forecast: auroraForecast(cell, r.overhead, r.observed_input_at.toISOString(), r.valid_at.toISOString(), r.retrieved_at.toISOString()),
    })),
    truncated: rows.length > 100,
  };
}
