/** SQL transport for the same normalized report model used in IndexedDB. */
import { personalOwner } from "../storage/personal-scope.js";
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import { checkSportsReportTime, fullSportsReport, parseSportsReport, parseSportsQuery, SportsReportError, sportsReportId, summarizeSportsReport, type Row, type SummaryRow } from "./store-domain.js";
export { parseSportsReport, SportsReportError, type Crowds, type Metric } from "./store-domain.js";

export async function saveSportsReport(db: Database, input: unknown) {
  const owner = personalOwner();
  const report = parseSportsReport(input),
    payload = JSON.stringify(report);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":sports:" + report.id]);
    const existing = (
      await client.query<Row & { same: boolean }>(
        "SELECT payload,recorded_at,payload=$3::jsonb AS same FROM sports_reports WHERE owner_id=$1 AND id=$2",
        [owner, report.id, payload],
      )
    ).rows[0];
    if (existing) {
      if (!existing.same) throw new SportsReportError("That ID is already used by a different report.", 409);
      return fullSportsReport(existing);
    }
    checkSportsReportTime(report);
    return fullSportsReport(await persistSportsReport(client, owner, report));
  });
}
export async function persistSportsReport(client: DatabaseClient, owner: string, report: Row["payload"], recordedAt?: string) {
    const summary = summarizeSportsReport(report);
    const row = (
      await client.query<Row>(
        `INSERT INTO sports_reports
      (owner_id,id,kind,sport,occurred_at,payload,summary,recorded_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,COALESCE($8::timestamptz,clock_timestamp()))
      RETURNING payload,recorded_at`,
        [owner, report.id, report.kind, report.sport, report.occurredAt, JSON.stringify(report), JSON.stringify(summary), recordedAt ?? null],
      )
    ).rows[0];
    if (!row) throw new Error("Could not save sports report.");
    const now = row.recorded_at.toISOString();
    await appendEvent(client, {
      id: randomUUID(),
      type: "sports.report.recorded",
      version: 1,
      aggregateId: report.id,
      aggregateSequence: 1,
      scope: { ownerId: owner },
      correlationId: report.id,
      occurredAt: report.occurredAt,
      recordedAt: now,
      payload: { reportId: report.id, kind: report.kind },
    });
    return row;
}
export async function listSportsReports(db: Database, query: unknown = {}) {
  const owner = personalOwner();
  const { sport, kind, from, to } = parseSportsQuery(query);
  const { rows } = await db.pool.query<SummaryRow>(
    `SELECT summary,recorded_at FROM sports_reports
    WHERE owner_id=$1 AND ($2::text IS NULL OR sport=$2) AND ($3::text IS NULL OR kind=$3)
    AND ($4::timestamptz IS NULL OR occurred_at >= $4) AND ($5::timestamptz IS NULL OR occurred_at < $5)
    ORDER BY occurred_at DESC,recorded_at DESC,id LIMIT 101`,
    [owner, sport || null, kind, from, to],
  );
  return {
    reports: rows.slice(0, 100).map((row) => ({ ...row.summary, recordedAt: row.recorded_at.toISOString() })),
    truncated: rows.length > 100,
  };
}
export async function getSportsReport(db: Database, id: unknown) {
  const owner = personalOwner();
  const { rows } = await db.pool.query<Row>("SELECT payload,recorded_at FROM sports_reports WHERE owner_id=$1 AND id=$2", [
    owner,
    sportsReportId(id),
  ]);
  return rows[0] ? fullSportsReport(rows[0]) : null;
}
