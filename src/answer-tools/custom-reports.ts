/** Plain-data report forms. An agent may draft a schema; only an explicit owner action saves answers. */
import { personalOwner } from "../storage/personal-scope.js";
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import { reportIconIds, reportIllustrationIds } from "./report-art.js";
import { parseTheme } from "./appearance.js";
import type { Database } from "../storage/database.js";

import { CustomReportError, parseReportSpec, parseCustomReportValues, parseReportSubmission } from "./custom-report-domain.js";
export { CustomReportError, parseCustomReportValues, type CustomReportSpec } from "./custom-report-domain.js";

export const hostedReportRules = { iconIds: reportIconIds, illustrationIds: reportIllustrationIds, parseTheme };
export const parseCustomReportSpec = (input: unknown) => parseReportSpec(input, hostedReportRules);
interface Row { id: string; spec: unknown; responses: unknown; created_at: Date }

function output(row: Row) {
  const spec = parseCustomReportSpec(row.spec);
  return { id: row.id, spec, values: parseCustomReportValues(spec, row.responses), createdAt: row.created_at.toISOString() };
}
export async function listCustomReports(db: Database) {
  const owner = personalOwner();
  const { rows } = await db.pool.query<Row>("SELECT * FROM custom_reports WHERE owner_id=$1 ORDER BY created_at DESC,id LIMIT 100", [
    owner,
  ]);
  return rows.map(output);
}
export async function saveCustomReport(db: Database, input: unknown) {
  const owner = personalOwner();
  const { id, spec, values } = parseReportSubmission(input, hostedReportRules);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":custom-report:" + id]);
    const before = (await client.query<Row>("SELECT * FROM custom_reports WHERE owner_id=$1 AND id=$2", [owner, id])).rows[0];
    if (before) {
      const previous = output(before);
      if (JSON.stringify(previous.spec) !== JSON.stringify(spec) || JSON.stringify(previous.values) !== JSON.stringify(values))
        throw new CustomReportError("This report ID already holds different answers.", 409);
      return previous;
    }
    const now = new Date();
    const row = (
      await client.query<Row>(
        `INSERT INTO custom_reports(owner_id,id,spec,responses,created_at) VALUES($1,$2,$3::jsonb,$4::jsonb,$5) RETURNING *`,
        [owner, id, JSON.stringify(spec), JSON.stringify(values), now],
      )
    ).rows[0];
    if (!row) throw new Error("Report not saved.");
    await appendEvent(client, {
      id: randomUUID(),
      type: "customReport.saved",
      version: 1,
      aggregateId: id,
      aggregateSequence: 1,
      scope: { ownerId: owner },
      correlationId: id,
      occurredAt: now.toISOString(),
      recordedAt: now.toISOString(),
      payload: { reportId: id },
    });
    return output(row);
  });
}
