/** Household identities and rules shared by both storage engines. */
export const primaryProfileId = "self-hosted";
const relationships = ["self", "wife", "husband", "partner", "child", "other"] as const;
export interface HouseholdProfile {
  id: string;
  name: string;
  relationship: (typeof relationships)[number];
}
export class HouseholdError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function isProfileId(id: unknown): id is string {
  return typeof id === "string" && (id === primaryProfileId || uuid.test(id));
}
export function parseHouseholdProfile(input: unknown) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !["id", "name", "relationship"].includes(k))
  )
    throw new HouseholdError("Enter a profile name and relationship.");
  const { id, name, relationship } = input as Record<string, unknown>;
  if (id !== undefined && !isProfileId(id)) throw new HouseholdError("Choose a valid household profile.");
  const label = typeof name === "string" ? name.trim().normalize("NFC") : "";
  if (!label || label.length > 60 || /[\p{Cc}\p{Cf}]/u.test(label)) throw new HouseholdError("Use a name of 1 to 60 characters.");
  const rel = id === primaryProfileId ? "self" : (relationship ?? "other");
  if (!relationships.some((item) => item === rel) || (rel === "self" && id !== primaryProfileId))
    throw new HouseholdError("Choose a supported household relationship.");
  return { id, label, rel: rel as HouseholdProfile["relationship"] };
}
