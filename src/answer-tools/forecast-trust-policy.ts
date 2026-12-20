import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
/** Store explicit trust preferences separately from measured forecast verification. */
import type { Database } from "../storage/database.js";
import { personalOwner } from "../storage/personal-scope.js";
import { defaultForecastTrustPolicy, draftTrustPolicy, ForecastTrustPolicyError, parsePolicyRules, type ForecastTrustPolicy } from "./forecast-trust-domain.js";
export { draftTrustPolicy, ForecastTrustPolicyError, trustSources } from "./forecast-trust-domain.js";
type Row={revision:number;rules:unknown;auto_learn:boolean;updated_at:Date};
function unpack(row: Row | undefined): ForecastTrustPolicy {
  return row
    ? { revision: row.revision, rules: parsePolicyRules(row.rules), autoLearn: row.auto_learn, updatedAt: row.updated_at.toISOString() }
    : defaultForecastTrustPolicy();
}
export async function readForecastTrustPolicy(db: Database | null): Promise<ForecastTrustPolicy> {
  if (!db) return unpack(undefined);
  const { rows } = await db.pool.query<Row>("SELECT revision,rules,auto_learn,updated_at FROM forecast_trust_policies WHERE owner_id=$1", [
    personalOwner(),
  ]);
  return unpack(rows[0]);
}
export async function saveForecastTrustPolicy(db: Database, input: unknown) {
  const draft = draftTrustPolicy(input),
    owner = personalOwner();
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["forecast-trust:" + owner]);
    const before = (
      await client.query<Row>("SELECT revision,rules,auto_learn,updated_at FROM forecast_trust_policies WHERE owner_id=$1", [owner])
    ).rows[0];
    if ((before?.revision ?? 0) !== draft.revision)
      throw new ForecastTrustPolicyError("Trust rules changed. Review the latest rules and try again.", 409);
    const { rows } = await client.query<Row>(
      `INSERT INTO forecast_trust_policies(owner_id,revision,rules,auto_learn)
      VALUES($1,1,$2::jsonb,$3) ON CONFLICT(owner_id) DO UPDATE
      SET revision=forecast_trust_policies.revision+1,rules=excluded.rules,auto_learn=excluded.auto_learn,updated_at=clock_timestamp()
      RETURNING revision,rules,auto_learn,updated_at`,
      [owner, JSON.stringify(draft.rules), draft.autoLearn ?? before?.auto_learn ?? false],
    );
    const policy = unpack(rows[0]);
    const id = randomUUID(),
      at = policy.updatedAt ?? new Date().toISOString();
    await appendEvent(client, {
      id,
      type: "forecast-trust.policy.changed",
      version: 1,
      aggregateId: "forecast-trust:" + owner,
      aggregateSequence: policy.revision,
      scope: { ownerId: owner },
      correlationId: id,
      occurredAt: at,
      recordedAt: at,
      payload: { revision: policy.revision, ruleCount: policy.rules.length, autoLearn: policy.autoLearn },
    });
    return policy;
  });
}
