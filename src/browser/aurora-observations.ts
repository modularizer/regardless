/** Profile-local immutable sightings. They are never mixed with NOAA forecasts. */
import { locationKey } from "../archive/location-key.js";
import { astronomyDayBounds } from "../astronomy/day.js";
import { AuroraObservationError, auroraObservationPageSize, parseAuroraObservation, parseAuroraObservationQuery,
  publicAuroraObservation, type AuroraObservationRecord } from "../aurora/observation-domain.js";
import { resolveLocalTime } from "../personal-weather/log-domain.js";
import { record } from "../weather/model.js";
import { recentViews, saveView } from "./capture-index.js";

function scope(profile: string) {
  if (profile !== "self-hosted" && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(profile))
    throw new AuroraObservationError("Invalid observation profile.");
  return "aurora-sightings:" + profile;
}

export async function browserAuroraObservations(input: unknown, profile: string) {
  const q = parseAuroraObservationQuery(input);
  const { from, to } = astronomyDayBounds(q.date, q.timezone);
  const at = locationKey(q) + "|";
  const result = await recentViews<AuroraObservationRecord>(scope(profile), at + new Date(from).toISOString(),
    at + new Date(to - 1).toISOString() + "\uffff", auroraObservationPageSize);
  return { observations: result.rows.map(row => publicAuroraObservation(row.item)), truncated: result.truncated };
}

export async function saveBrowserAuroraObservation(input: unknown, profile: string) {
  const values = record(input);
  const allowed = ["id", "latitude", "longitude", "timezone", "date", "localTime", "sighting", "notes", "brightness", "direction"];
  if (Object.keys(values).some(key => !allowed.includes(key)) || typeof values.timezone !== "string")
    throw new AuroraObservationError("Unknown or malformed aurora observation fields.");
  const { date: _date, localTime, ...entry } = values;
  const checked = parseAuroraObservation({ ...entry, observedAt: resolveLocalTime(localTime, values.timezone) });
  const now = new Date().toISOString();
  if (checked.observedAt > now) throw new AuroraObservationError("An observation can’t be dated in the future.");
  const saved = await saveView<AuroraObservationRecord>(scope(profile), checked.id, locationKey(checked) + "|" + checked.observedAt,
    { ...checked, recordedAt: now });
  const { recordedAt: _timestamp, ...original } = saved.item;
  if (Object.keys(checked).some(key => checked[key as keyof typeof checked] !== original[key as keyof typeof checked]))
    throw new AuroraObservationError("This observation ID is already used for a different report.", 409);
  return publicAuroraObservation(saved.item);
}
