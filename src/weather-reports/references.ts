import { randomUUID } from "node:crypto";
import type { Database } from "../storage/database.js";
import { personalOwner } from "../storage/personal-scope.js";
import { discoverPublicWeather, PublicWeatherError } from "./discovery.js";

type Candidate = Awaited<ReturnType<typeof discoverPublicWeather>>["reports"][number];
const drafts = new Map<string, { owner: string; report: Candidate; expires: number }>();
export async function reviewPublicReports(input: unknown) {
  const result = await discoverPublicWeather(input),
    owner = personalOwner(),
    now = Date.now();
  for (const [key, value] of drafts) if (value.expires <= now) drafts.delete(key);
  return {
    ...result,
    reports: result.reports.map((report) => {
      if (drafts.size >= 300) {
        const first = drafts.keys().next().value;
        if (first) drafts.delete(first);
      }
      const reviewId = randomUUID();
      drafts.set(reviewId, { owner, report, expires: now + 20 * 60_000 });
      return { ...report, reviewId };
    }),
  };
}
export async function savePublicReport(db: Database, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).join() !== "reviewId")
    throw new PublicWeatherError("Choose a report from review first.");
  const reviewId = (input as { reviewId?: unknown }).reviewId;
  const draft = typeof reviewId === "string" ? drafts.get(reviewId) : undefined;
  const owner = personalOwner();
  if (!draft || draft.owner !== owner || draft.expires <= Date.now())
    throw new PublicWeatherError("This review expired. Search for the report again.", 404);
  const r = draft.report;
  await db.pool.query(
    `INSERT INTO weather_report_references
    (owner_id,id,source_id,source_label,kind,title,source_url,published_at,photo_count)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(owner_id,id) DO NOTHING`,
    [owner, r.id, r.sourceId, r.sourceLabel, r.kind, r.title, r.url, r.publishedAt, Math.min(64, r.photoCount)],
  );
  return { saved: true, id: r.id };
}
export async function listSavedPublicReports(db: Database) {
  const { rows } = await db.pool.query(
    `SELECT evidence.id,report.source_id AS "sourceId",
    report.source_label AS "sourceLabel",evidence.kind,report.title,report.source_url AS url,
    evidence.published_at AS "publishedAt",evidence.photo_count AS "photoCount",evidence.saved_at AS "savedAt",
    evidence.trust
    FROM saved_public_weather_report_evidence AS evidence
    JOIN weather_report_references AS report ON report.owner_id=evidence.owner_id AND report.id=evidence.id
    WHERE evidence.owner_id=$1 AND report.owner_id=$1 ORDER BY evidence.saved_at DESC,evidence.id`,
    [personalOwner()],
  );
  return { reports: rows };
}
