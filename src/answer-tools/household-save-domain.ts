/** Shared reviewed-household batch validation. */
import { HouseholdError, isProfileId } from "../storage/household-domain.js";
export function parseHouseholdObservations(input: unknown) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !["latitude", "longitude", "timezone", "localTime", "entries"].includes(k))
  )
    throw new HouseholdError("Enter a place, time and reviewed people.");
  const { latitude, longitude, timezone, localTime, entries } = input as Record<string, unknown>;
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 8) throw new HouseholdError("Review between one and eight people.");
  const people = new Set<string>();
  return entries.map((entry: unknown) => {
    if (
      !entry ||
      typeof entry !== "object" ||
      Array.isArray(entry) ||
      !Object.hasOwn(entry, "profileId") ||
      !("profileId" in entry) ||
      !isProfileId(entry.profileId) ||
      people.has(entry.profileId)
    )
      throw new HouseholdError("Each observation must have a distinct household profile.");
    const { profileId, ...details } = entry;
    if (
      Object.keys(details).some(
        (k) =>
          !["id", "notes", "measurements", "activity", "clothing", "comfort", "layersKeptOn", "layersTakenOff", "layersAdded"].includes(k),
      )
    )
      throw new HouseholdError("Unexpected observation fields.");
    people.add(profileId);
    return { profileId, input: { measurements: {}, ...details, kind: "observation", latitude, longitude, timezone, localTime } };
  });
}
