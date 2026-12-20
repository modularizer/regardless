import { requireHouseholdProfile } from "../storage/household.js";
import type { Database } from "../storage/database.js";
import { insertResolvedWeather } from "../personal-weather/log.js";
import type { EntryRow } from "../personal-weather/log-domain.js";
import { receiptPageSize, type Cursor } from "./archive-sync.js";
import { samePersonalLog } from "./personal-log.js";

export class PostgresPersonalLogSync {
  constructor(private readonly db: Database, private readonly owner: string) {}

  async list(after: Cursor) {
    await requireHouseholdProfile(this.db.pool, this.owner);
    const { rows } = await this.db.pool.query<{ id: string }>(
      "SELECT id FROM personal_weather_entries WHERE owner_id=$1 AND id > COALESCE($2::uuid,'00000000-0000-0000-0000-000000000000') ORDER BY id LIMIT $3",
      [this.owner, after, receiptPageSize + 1],
    );
    const ids = rows.slice(0, receiptPageSize).map(row => row.id);
    return { ids, after: rows.length > receiptPageSize ? ids.at(-1) ?? null : null };
  }

  async read(id: string) {
    await requireHouseholdProfile(this.db.pool, this.owner);
    const { rows } = await this.db.pool.query<EntryRow>(
      "SELECT * FROM personal_weather_entries WHERE owner_id=$1 AND id=$2", [this.owner, id],
    );
    return rows[0] ?? null;
  }

  async accept(row: EntryRow): Promise<"inserted" | "exists" | "conflict"> {
    return this.db.transaction(async client => {
      await requireHouseholdProfile(client, this.owner);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [this.owner + ":personal-weather:" + row.id]);
      const { rows } = await client.query<EntryRow>("SELECT * FROM personal_weather_entries WHERE owner_id=$1 AND id=$2", [this.owner, row.id]);
      const prior = rows[0];
      if (prior) return samePersonalLog(prior, row) ? "exists" : "conflict";
      try { await insertResolvedWeather(client, this.owner, row); }
      catch (error) {
        // Existing UUID in a different profile, including an insert racing with this one.
        if (error instanceof Error && "status" in error && error.status === 409) return "conflict";
        throw error;
      }
      return "inserted";
    });
  }
}
