/** Immutable observations of operator-authorized grooming exports. Does not fetch any URLs. */
import { createHash, randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { encodePayload } from "../storage/payload-codec.js";
import { SportsReportError, parseSportsReport } from "./store.js";

const hash = (body: string) => createHash("sha256").update(body).digest("hex");
interface Source {
  id: string;
  label: string;
  area: string;
  publicUrl?: string;
}
type Report = ReturnType<typeof parseSportsReport>;
type Summary = Omit<Report, "segments"> & { routePointCount: number; mapSegments?: { latitude: number; longitude: number }[][] };
type Provenance = {
  sourceId: string;
  sourceLabel: string;
  sourceArea: string;
  sourceUrl?: string;
  retrievedAt: string;
  recordedAt: string;
};
export type GroomingFeedSummary = Summary & Provenance;
export type GroomingFeedReport = Report & Provenance & { routePointCount: number };
type ReceiptRow = {
  source_id: string;
  source_label: string;
  source_area: string;
  source_url: string | null;
  retrieved_at: Date;
  recorded_at: Date;
};
type Row = ReceiptRow & { report: Report; summary: Summary };

function object(raw: unknown, keys: readonly string[]) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some((k) => !keys.includes(k)))
    throw new SportsReportError("Unexpected grooming feed fields.");
  return raw as Record<string, unknown>;
}
function label(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value))
    throw new SportsReportError("Invalid grooming source or event label.");
  return value.trim();
}
function sourceId(value: unknown) {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(value)) throw new SportsReportError("Invalid grooming source ID.");
  return value;
}
function sourceOf(raw: unknown): Source {
  const v = object(raw, ["id", "label", "area", "publicUrl"]),
    id = sourceId(v.id);
  let publicUrl: string | undefined;
  if (v.publicUrl !== undefined) {
    try {
      const u = new URL(label(v.publicUrl, 500));
      if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) throw Error();
      publicUrl = u.href;
    } catch {
      throw new SportsReportError("Use a public HTTPS source link without credentials, query parameters, or a fragment.");
    }
  }
  return { id, label: label(v.label, 120), area: label(v.area, 120), ...(publicUrl ? { publicUrl } : {}) };
}
function instant(value: unknown) {
  return parseSportsReport({
    id: "00000000-0000-4000-8000-000000000000",
    kind: "grooming",
    point: { latitude: 0, longitude: 0 },
    sport: "Nordic skiing",
    name: "Timestamp validation",
    occurredAt: value,
  }).occurredAt;
}
function routeSummary(report: Report): Summary {
  const { segments, ...rest } = report;
  let budget = 120;
  const mapSegments: NonNullable<Summary["mapSegments"]> = [];
  const first = segments?.[0]?.[0];
  for (const [i, segment] of (segments ?? []).entries()) {
    if (budget < Math.min(2, segment.length)) break;
    const count = Math.min(budget, segment.length, Math.max(2, Math.floor(budget / ((segments?.length ?? 0) - i))));
    mapSegments.push(
      Array.from({ length: count }, (_, n) => {
        const p = segment[count === 1 ? 0 : Math.round((n * (segment.length - 1)) / (count - 1))]!;
        return { latitude: p.latitude, longitude: p.longitude };
      }),
    );
    budget -= count;
  }
  const point = rest.point ?? (first ? { latitude: first.latitude, longitude: first.longitude } : undefined);
  return {
    ...rest,
    ...(point ? { point } : {}),
    routePointCount: segments?.reduce((count, seg) => count + seg.length, 0) ?? 0,
    ...(mapSegments.length ? { mapSegments } : {}),
  };
}
function reports(body: string, retrievedAt: string) {
  if (typeof body !== "string" || Buffer.byteLength(body) > 4_000_000)
    throw new SportsReportError("Grooming feed must be JSON under 4 MB.");
  let decoded: unknown;
  try {
    decoded = JSON.parse(body);
  } catch {
    throw new SportsReportError("Grooming feed is not valid JSON.");
  }
  const v = object(decoded, ["version", "events"]);
  if (v.version !== 1 || !Array.isArray(v.events) || v.events.length > 500)
    throw new SportsReportError("Use a version 1 grooming export with up to 500 events.");
  const seen = new Set<string>();
  return Array.from(v.events, (raw) => {
    const e = object(raw, ["id", "name", "groomedAt", "point", "segments", "status", "notes"]),
      eventId = label(e.id, 160);
    if (seen.has(eventId)) throw new SportsReportError("Each grooming event ID may appear once per export.");
    seen.add(eventId);
    const { id, ...fields } = parseSportsReport({
      id: randomUUID(),
      kind: "grooming",
      sport: "Nordic skiing",
      name: e.name,
      occurredAt: e.groomedAt,
      point: e.point,
      segments: e.segments,
      status: e.status,
      notes: e.notes,
    });
    if (Date.parse(fields.occurredAt) > Date.parse(retrievedAt) + 60_000)
      throw new SportsReportError("Grooming times must be in the past when the export was retrieved.");
    return { eventId, report: { id, ...fields }, fingerprint: hash(JSON.stringify(fields)) };
  });
}
export async function saveGroomingFeed(db: Database, source: Source, body: string, retrievedAt?: string) {
  const site = sourceOf(source),
    time = instant(retrievedAt ?? new Date().toISOString());
  if (Date.parse(time) > Date.now() + 60_000) throw new SportsReportError("Grooming retrieval time can't be in the future.");
  const items = reports(body, time),
    encoded = await encodePayload(body),
    sha = hash(body);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["grooming-feed:" + site.id]);
    const prior = (
      await client.query<{ id: string }>(`SELECT id FROM grooming_feed_receipts WHERE source_id=$1 AND retrieved_at=$2 AND sha256=$3`, [
        site.id,
        time,
        sha,
      ])
    ).rows[0];
    if (prior) return { receiptId: prior.id, events: items.length, changed: 0, retrievedAt: time };
    await client.query("INSERT INTO grooming_feed_payloads (sha256,body,body_gzip) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [
      sha,
      encoded.text,
      encoded.gzip,
    ]);
    const receiptId = randomUUID();
    await client.query(
      `INSERT INTO grooming_feed_receipts (id,source_id,source_label,source_area,source_url,sha256,retrieved_at)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [receiptId, site.id, site.label, site.area, site.publicUrl ?? null, sha, time],
    );
    let changed = 0;
    for (const { eventId, report, fingerprint } of items) {
      const existing = (
        await client.query<{ id: string }>(`SELECT id FROM grooming_feed_revisions WHERE source_id=$1 AND event_id=$2 AND fingerprint=$3`, [
          site.id,
          eventId,
          fingerprint,
        ])
      ).rows[0];
      if (!existing) {
        await client.query(
          `INSERT INTO grooming_feed_revisions (id,source_id,event_id,fingerprint,occurred_at,report,summary)
          VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
          [report.id, site.id, eventId, fingerprint, report.occurredAt, JSON.stringify(report), JSON.stringify(routeSummary(report))],
        );
        changed++;
      }
      await client.query("INSERT INTO grooming_feed_receipt_events (receipt_id,revision_id) VALUES($1,$2)", [
        receiptId,
        existing?.id ?? report.id,
      ]);
    }
    await appendEvent(client, {
      id: randomUUID(),
      type: "grooming.feed.recorded",
      version: 1,
      aggregateId: receiptId,
      aggregateSequence: 1,
      occurredAt: time,
      recordedAt: new Date().toISOString(),
      scope: { ownerId: "self-hosted" },
      correlationId: receiptId,
      payload: { receiptId, sourceId: site.id, eventCount: items.length },
    });
    return { receiptId, events: items.length, changed, retrievedAt: time };
  });
}
const selected = "v.id,v.event_id,v.occurred_at,r.source_id,r.source_label,r.source_area,r.source_url,r.retrieved_at,r.recorded_at";
const joins =
  "FROM grooming_feed_revisions v JOIN grooming_feed_receipt_events e ON e.revision_id=v.id JOIN grooming_feed_receipts r ON r.id=e.receipt_id";
function provenance(row: ReceiptRow): Provenance {
  return {
    sourceId: row.source_id,
    sourceLabel: row.source_label,
    sourceArea: row.source_area,
    ...(row.source_url ? { sourceUrl: row.source_url } : {}),
    retrievedAt: row.retrieved_at.toISOString(),
    recordedAt: row.recorded_at.toISOString(),
  };
}
export async function listGroomingFeedReports(
  db: Database,
  query: unknown = {},
): Promise<{ reports: GroomingFeedSummary[]; truncated: boolean }> {
  const v = object(query, ["sourceId", "from", "to"]),
    id = v.sourceId === undefined ? null : sourceId(v.sourceId),
    from = v.from === undefined ? null : instant(v.from),
    to = v.to === undefined ? null : instant(v.to);
  if (from && to && from >= to) throw new SportsReportError("The end of the date range must be after its start.");
  const { rows } = await db.pool.query<Pick<Row, "summary"> & ReceiptRow>(
    `SELECT * FROM (
    SELECT DISTINCT ON (r.source_id,v.event_id) ${selected},v.summary ${joins} WHERE ($1::text IS NULL OR r.source_id=$1)
    ORDER BY r.source_id,v.event_id,r.retrieved_at DESC,r.recorded_at DESC,r.id DESC
  ) recent WHERE ($2::timestamptz IS NULL OR occurred_at >= $2) AND ($3::timestamptz IS NULL OR occurred_at < $3)
    ORDER BY occurred_at DESC,retrieved_at DESC,id LIMIT 101`,
    [id, from, to],
  );
  return { reports: rows.slice(0, 100).map((row) => ({ ...row.summary, ...provenance(row) })), truncated: rows.length > 100 };
}
export async function getGroomingFeedReport(db: Database, id: string): Promise<GroomingFeedReport | null> {
  if (typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))
    throw new SportsReportError("Invalid grooming report ID.");
  const { rows } = await db.pool.query<Pick<Row, "report"> & ReceiptRow>(
    `SELECT ${selected},v.report ${joins} WHERE v.id=$1
    ORDER BY r.retrieved_at DESC,r.recorded_at DESC,r.id DESC LIMIT 1`,
    [id],
  );
  const row = rows[0];
  return row ? { ...row.report, ...provenance(row), routePointCount: row.report.segments?.reduce((c, s) => c + s.length, 0) ?? 0 } : null;
}
