/** Commit a reviewed sentence as one atomic operation, with each row in its own profile. */
import type { Database } from "../storage/database.js";
import { requireHouseholdProfile } from "../storage/household.js";
import { withPersonalOwner } from "../storage/personal-scope.js";
import { parseHouseholdObservations } from "./household-save-domain.js";
import { savePersonalWeather } from "../personal-weather/log.js";

export async function saveHouseholdObservations(db: Database, input: unknown) {
  const rows = parseHouseholdObservations(input);
  return db.transaction(async (client) => {
    const results = [];
    for (const { profileId, input: observation } of rows) {
      await requireHouseholdProfile(client, profileId);
      results.push({ profileId, observation: await withPersonalOwner(profileId, () => savePersonalWeather(db, observation, client)) });
    }
    return { observations: results };
  });
}
