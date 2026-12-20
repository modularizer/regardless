/** Shared household roster; a profile is not a separate login or access grant. */
import { randomUUID } from "node:crypto";
import type { Database, DatabaseClient } from "./database.js";
import { primaryProfileId } from "./personal-scope.js";

import { HouseholdError, isProfileId, parseHouseholdProfile, type HouseholdProfile } from "./household-domain.js";
export { HouseholdError, isProfileId, type HouseholdProfile } from "./household-domain.js";

export async function listHouseholdProfiles(db: Database): Promise<HouseholdProfile[]> {
  return (
    await db.pool.query<HouseholdProfile>(
      "SELECT id,name,relationship FROM household_profiles ORDER BY (id='self-hosted') DESC,created_at,id",
    )
  ).rows;
}
export async function requireHouseholdProfile(db: DatabaseClient, id: unknown): Promise<string> {
  if (!isProfileId(id)) throw new HouseholdError("Choose a valid household profile.");
  // Backward-compatible non-profile clients can use the legacy primary records.
  if (id === primaryProfileId) return id;
  const { rowCount } = await db.query("SELECT 1 FROM household_profiles WHERE id=$1", [id]);
  if (rowCount !== 1) throw new HouseholdError("That household profile is not available.", 404);
  return id;
}
export async function saveHouseholdProfile(db: Database, input: unknown): Promise<HouseholdProfile> {
  const { id, label, rel } = parseHouseholdProfile(input);
  try {
    return await db.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(1514396201)");
      if (id === undefined) {
        const { rows } = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM household_profiles");
        if ((rows[0]?.count ?? 0) >= 32) throw new HouseholdError("This household already has 32 profiles.", 409);
      }
      const result =
        id === undefined
          ? await client.query<HouseholdProfile>(
              "INSERT INTO household_profiles(id,name,relationship) VALUES($1,$2,$3) RETURNING id,name,relationship",
              [randomUUID(), label, rel],
            )
          : await client.query<HouseholdProfile>(
              "UPDATE household_profiles SET name=$2,relationship=$3 WHERE id=$1 RETURNING id,name,relationship",
              [id, label, rel],
            );
      if (!result.rows[0]) throw new HouseholdError("That household profile is not available.", 404);
      return result.rows[0];
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "23505")
      throw new HouseholdError("That name is already used in this household.", 409);
    throw error;
  }
}
