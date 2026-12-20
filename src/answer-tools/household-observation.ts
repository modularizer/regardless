/** Determine explicit speaker attribution locally before a household review. */
import { planObservation, type ObservationPlan } from "./observation-plan.js";

type Person = { id: string; name: string; relationship: string };
type Draft = { profileId: string; name: string; draft: ObservationPlan["draft"] };
export class HouseholdObservationError extends Error {
  readonly status = 400;
}
const verb =
  "wore|was wearing|felt|took off|added|put on|kept(?: on)?|was (?:walking|hiking|running|cycling|biking|skiing|snowshoeing|sitting|standing|gardening)";
const relations = "wife|husband|partner|spouse|child|son|daughter";
const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export async function planHouseholdObservation(
  question: string,
  profiles: readonly Person[],
  activeId: string,
): Promise<{ drafts: Draft[] } | undefined> {
  if (question.length > 2000) throw new HouseholdObservationError("Speak or type a short household observation.");
  const original = question.trim().replace(/^(?:please )?(?:record|log|save|note)(?: that)?\s+/i, "");
  const weatherClauses = [
    ...original.matchAll(
      /(?:^|[;,.]\s*|\s+and\s+)((?:it was|outside it was|the temperature was)\s+-?\d{1,3}(?:\.\d+)?\s*(?:°\s*[cf]|degrees?\s*(?:fahrenheit|celsius|[cf])\b|(?:fahrenheit|celsius|[cf])\b))(?=$|[;, .])/gi,
    ),
  ];
  const sentence = weatherClauses
    .reduceRight((text, match) => {
      const start = match.index,
        end = start + match[0].length;
      return text.slice(0, start) + text.slice(end);
    }, original)
    .trim()
    .replace(/^[;,]\s*/, "");
  const names = profiles
    .map((p) => p.name)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escape);
  const person = ["I", "we", "she", "he", "they", "my (?:" + relations + ")", ...names, "[\\p{L}][\\p{L}'’.-]*"];
  const subjects = new RegExp(
    "(?<sep>^|[;,.]\\s*|\\s+(?=I\\s)|\\s+(?:and|while|whereas|then)\\s+)(?<who>" + person.join("|") + ")\\s+(?=(?:" + verb + ")\\b)",
    "giu",
  );
  const matches = [...sentence.matchAll(subjects)];
  const explicit = matches.filter((m) => !["i", "she", "he", "they"].includes(normalize(m.groups?.who ?? "")));
  if (!explicit.length) {
    if (matches.some((m) => ["she", "he", "they"].includes(normalize(m.groups?.who ?? ""))))
      throw new HouseholdObservationError("Name the person instead of using an ambiguous pronoun.");
    // Don't let unsupported third-person outfit clauses silently become the active person's clothing.
    if (/\bmy\s+(?:wife|husband|partner|spouse|child|son|daughter)\s+(?:wore|was wearing|felt)\b/i.test(sentence))
      throw new HouseholdObservationError("Separate each person’s statement with ‘and’ or a semicolon.");
    return undefined;
  }
  const active = profiles.find((p) => p.id === activeId);
  if (!active) throw new HouseholdObservationError("Select the profile speaking before recording.");
  function resolve(label: string, last: Person | undefined): Person {
    const who = normalize(label);
    if (who === "i") return active!;
    if (who === "we") throw new HouseholdObservationError("Name each person and say what they wore instead of ‘we’.");
    if (["he", "she", "they"].includes(who)) {
      if (last && last.id !== activeId) return last;
      throw new HouseholdObservationError("Name the person instead of using an ambiguous pronoun.");
    }
    const relative = new RegExp("^my (" + relations + ")$", "i").exec(who)?.[1];
    if (relative && activeId !== "self-hosted")
      throw new HouseholdObservationError("Use the person’s profile name. Relationship labels are relative to the primary profile.");
    const synonyms =
      relative === "spouse"
        ? ["wife", "husband", "spouse", "partner"]
        : relative === "son" || relative === "daughter"
          ? [relative]
          : relative === "child"
            ? ["child", "son", "daughter"]
            : [relative];
    const candidates = profiles.filter((p) =>
      relative ? p.id !== activeId && synonyms.includes(normalize(p.relationship)) : normalize(p.name) === who,
    );
    if (candidates.length !== 1)
      throw new HouseholdObservationError(
        candidates.length
          ? "More than one profile matches “" + label + "”. Use their names."
          : "No household profile matches “" + label + "”. Add the person or use their profile name.",
      );
    return candidates[0]!;
  }
  const byPerson = new Map<string, { person: Person; phrases: string[] }>();
  let last: Person | undefined;
  for (const [index, match] of matches.entries()) {
    const label = match.groups?.who;
    if (!label) continue;
    const owner = resolve(label, last);
    const fragment = sentence.slice(match.index + match[0].length, matches[index + 1]?.index).trimEnd();
    const row = byPerson.get(owner.id) ?? { person: owner, phrases: [] };
    row.phrases.push("I " + fragment);
    byPerson.set(owner.id, row);
    last = owner;
  }
  const shared =
    weatherClauses.map((match) => match[1]).join("; ") ||
    sentence
      .slice(0, matches[0]?.index ?? 0)
      .trim()
      .replace(/[,;\s]+$/, "");
  const drafts = await Promise.all(
    [...byPerson.values()].map(async ({ person, phrases }): Promise<Draft> => {
      const parsed = await planObservation({ question: phrases.join("; "), allowCloud: false });
      const weather = /\b(?:it was|outside|weather|temperature)\b/i.test(shared)
        ? await planObservation({ question: shared, allowCloud: false })
        : undefined;
      const draft = {
        ...parsed.draft,
        ...(weather?.draft.measurements && !parsed.draft.measurements ? { measurements: weather.draft.measurements } : {}),
        ...(weather ? { notes: shared + "; " + parsed.draft.notes } : {}),
      };
      if (!draft.clothing && !draft.comfort && !draft.activity && !draft.layersAdded && !draft.layersKeptOn && !draft.layersTakenOff)
        throw new HouseholdObservationError(
          "I couldn’t identify what to record for " + person.name + ". Say what they wore or how they felt.",
        );
      return { profileId: person.id, name: person.name, draft };
    }),
  );
  return { drafts };
}
