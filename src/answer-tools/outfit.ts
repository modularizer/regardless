/** PostgreSQL access for the shared outfit matching logic. */
import { locationKey } from "../archive/location-key.js";
import { personalOwner } from "../storage/personal-scope.js";
import type { Database } from "../storage/database.js";
import { evaluateOutfit, parseOutfitInput, type OutfitObservation } from "./outfit-domain.js";
export * from "./outfit-domain.js";

export async function suggestOutfit(db: Database, value: unknown) {
  const input = parseOutfitInput(value);
  const rows = await db.pool.query<OutfitObservation>(
    `
    SELECT id::text,valid_at,measurements,activity,comfort,clothing,layers_kept_on,layers_taken_off,layers_added,notes,wardrobe
      FROM personal_weather_entries
      WHERE owner_id=$2 AND location_key=$1 AND kind='observation' AND valid_at<=now()
        AND (clothing<>'' OR comfort IS NOT NULL OR layers_kept_on<>'' OR layers_taken_off<>'' OR layers_added<>'' OR jsonb_array_length(wardrobe)>0)
        AND measurements ? 'temperatureC'
      ORDER BY valid_at DESC, id LIMIT 500`,
    [locationKey(input), personalOwner()],
  );
  return evaluateOutfit(input, rows.rows);
}
