import type { Database, DatabaseClient } from "../storage/database.js";
import { requireHouseholdProfile } from "../storage/household.js";
import { hostedReportRules } from "../answer-tools/custom-reports.js";
import type { CheckinRow } from "../answer-tools/checkins-domain.js";
import { receiptPageSize, type Cursor } from "./archive-sync.js";
import { decodeCheckinReplica, decodeReportReplica, encodeCheckin, compareCheckin, compareReport,
  type ReportReplica, type ReportKind } from "./reports.js";

export class PostgresReportCheckinSync {
  constructor(private db: Database, private owner: string, private kind: ReportKind) {}
  reader = {
    list: async (after: Cursor) => {
      await requireHouseholdProfile(this.db.pool, this.owner);
      const table = this.kind === "report" ? "custom_reports" : "personal_checkins";
      const { rows } = await this.db.pool.query<{id: string}>(
        "SELECT id FROM " + table + " WHERE owner_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3",
        [this.owner, after, receiptPageSize + 1],
      );
      const ids = rows.slice(0, receiptPageSize).map(row => row.id);
      return { ids, after: rows.length > receiptPageSize ? ids.at(-1) ?? null : null };
    },
    read: async (id: string) => {
      await requireHouseholdProfile(this.db.pool, this.owner);
      if (this.kind === "report") {
        const row = await this.readReport(this.db.pool, id);
        return row ? { ...row, version: 1 } : null;
      }
      const row = await this.readCheckin(this.db.pool, id);
      return row ? encodeCheckin(row) : null;
    },
  };
  private async readReport(client: DatabaseClient, id: string): Promise<ReportReplica | null> {
    const row = (await client.query<{spec: unknown; responses: unknown; created_at: Date}>(
      "SELECT spec,responses,created_at FROM custom_reports WHERE owner_id=$1 AND id=$2", [this.owner,id],
    )).rows[0];
    return row ? decodeReportReplica({ version: 1, id, spec: row.spec, values: row.responses,
      createdAt: row.created_at.toISOString() }, hostedReportRules) : null;
  }
  private async readCheckin(client: DatabaseClient, id: string, lock = false) {
    return (await client.query<CheckinRow>("SELECT * FROM personal_checkins WHERE owner_id=$1 AND id=$2" + (lock ? " FOR UPDATE" : ""),
      [this.owner,id])).rows[0] ?? null;
  }
  async accept(raw: unknown) {
    if (this.kind === "report") {
      let next: ReportReplica;
      try { next = decodeReportReplica(raw, hostedReportRules); } catch { return "invalid"; }
      return this.db.transaction(async client => {
        await requireHouseholdProfile(client, this.owner);
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [this.owner + ":custom-report:" + next.id]);
        const result = compareReport(await this.readReport(client, next.id), next);
        if (result === "inserted") await client.query(
          "INSERT INTO custom_reports(owner_id,id,spec,responses,created_at) VALUES($1,$2,$3::jsonb,$4::jsonb,$5)",
          [this.owner,next.id,JSON.stringify(next.spec),JSON.stringify(next.values),next.createdAt]);
        return result;
      });
    }
    let next: CheckinRow;
    try { next = decodeCheckinReplica(raw); } catch { return "invalid"; }
    return this.db.transaction(async client => {
      await requireHouseholdProfile(client, this.owner);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [this.owner + ":checkins"]);
      const current = await this.readCheckin(client, next.id, true);
      const result = compareCheckin(current, next);
      if (result === "inserted") {
        if (!next.completed_at) {
          const n = (await client.query<{n: number}>("SELECT count(*)::int AS n FROM personal_checkins WHERE owner_id=$1 AND completed_at IS NULL", [this.owner])).rows[0]?.n ?? 0;
          if (n >= 200) return "conflict";
        }
        await client.query("INSERT INTO personal_checkins(owner_id,id,label,due_at,first_at,repeat,timezone,revision,completed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          [this.owner,next.id,next.label,next.due_at,next.first_at,next.repeat,next.timezone,next.revision,next.completed_at]);
      } else if (result === "updated") await client.query(
        "UPDATE personal_checkins SET due_at=$3,revision=$4,completed_at=$5 WHERE owner_id=$1 AND id=$2",
        [this.owner,next.id,next.due_at,next.revision,next.completed_at]);
      return result;
    });
  }
}
