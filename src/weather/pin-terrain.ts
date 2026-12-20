/** Terrain at an explicitly chosen U.S. pin, not the user's device altitude. */
import { parseWeeklyLocation } from "./location-query.js";
import { record } from "./model.js";
import { getSource, sourceURL } from "./upstream.js";

const empty = { elevationM: null, source: null } as const;
const day = 86_400_000;
const usZones = new Set("Pacific/Pago_Pago Pacific/Guam Pacific/Saipan America/Puerto_Rico America/New_York America/Detroit America/Kentucky/Louisville America/Kentucky/Monticello America/Indiana/Indianapolis America/Indiana/Vincennes America/Indiana/Winamac America/Indiana/Marengo America/Indiana/Petersburg America/Indiana/Vevay America/Chicago America/Indiana/Tell_City America/Indiana/Knox America/Menominee America/North_Dakota/Center America/North_Dakota/New_Salem America/North_Dakota/Beulah America/Denver America/Boise America/Phoenix America/Los_Angeles America/Anchorage America/Juneau America/Sitka America/Metlakatla America/Yakutat America/Nome America/Adak Pacific/Honolulu America/St_Thomas US/Pacific US/Mountain US/Arizona US/Central US/Eastern US/Alaska US/Hawaii".split(" "));

export async function pinTerrain(input: unknown, now = new Date()) {
  const { latitude, longitude, timezone } = parseWeeklyLocation(input, now);
  if (record(input).scope !== "selected-us-pin" || !usZones.has(timezone)) return empty;
  try {
    const response = await getSource(
      sourceURL("https://epqs.nationalmap.gov/v1/json", {
        x: longitude, y: latitude, wkid: 4326, units: "Meters", includeDate: "False",
      }),
      90 * day,
      { timeout: 1800, maxBytes: 16_000 },
    );
    const { value, location } = record(JSON.parse(response.body));
    const { x, y } = record(location);
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y) ||
      Math.abs(x - longitude) > 1e-5 || Math.abs(y - latitude) > 1e-5) return empty;
    const meters = typeof value === "number" ? value :
      typeof value === "string" && /^-?\d{1,4}(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
    if (!Number.isFinite(meters) || meters < -500 || meters > 9000) return empty;
    return { elevationM: Number(meters.toFixed(1)), source: "USGS 3DEP" } as const;
  } catch {
    return empty;
  }
}
