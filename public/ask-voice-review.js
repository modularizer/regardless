/** Explicit conversational review commands. Arbitrary speech is never a confirmation. */
export const reviewHelp = "Say save, cancel, repeat, or tell me what someone wore instead.";
const clean = (value) =>
  String(value ?? "")
    .trim()
    .replace(/[.!?]+$/, "")
    .trim();
export function reviewIntent(input) {
  const said = clean(input);
  const simple = said.toLowerCase().replace(/^(?:please\s+)|(?:\s+please)$/g, "");
  if (/^(?:save|confirm)(?: (?:it|that|this|both|both outfits|the outfits?|the observation|the draft|my outfit))?$/.test(simple))
    return { kind: "save" };
  if (/^(?:cancel|discard|don['’]t save)(?: (?:it|that|this|both|the draft|the outfits?))?$/.test(simple)) return { kind: "cancel" };
  if (/^(?:repeat|read (?:it|that) back|what can i say|help|say that again)$/.test(simple)) return { kind: "repeat" };
  const clock = /^(?:(?:it was|the time was|at)\s+)?(\d{1,2})(?::([0-5]\d))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?$/i.exec(said);
  if (clock) {
    const hours = Number(clock[1]),
      meridiem = clock[3]?.toLowerCase()[0];
    if (meridiem ? hours >= 1 && hours <= 12 : hours <= 23 && clock[2] !== undefined)
      return {
        kind: "time",
        time: String(meridiem ? (hours % 12) + (meridiem === "p" ? 12 : 0) : hours).padStart(2, "0") + ":" + (clock[2] ?? "00"),
      };
  }
  const direct = /^(?:actually[,:]?\s+|no[,:]?\s+)?(.+?)\s+(?:wore|was wearing)\s+(.+)$/i.exec(said);
  const change = /^(?:please\s+)?(?:change|correct)\s+(.+?)['’]s\s+(?:clothes|clothing|outfit)\s+to\s+(.+)$/i.exec(said);
  const match = change ?? direct;
  if (match) {
    const person = match[1].trim(),
      clothing = match[2].replace(/\s+instead$/i, "").trim();
    if (person.length <= 70 && clothing.length <= 300 && !/\b(?:and|while)\s+[^,;.]+\s+(?:wore|was wearing)\b/i.test(clothing))
      return { kind: "correct", person: /^i$/i.test(person) ? "me" : person, clothing };
  }
  return { kind: "unknown" };
}
export function sessionIntent(input) {
  const said = clean(input).toLowerCase();
  if (/^(?:end (?:voice|conversation)|stop listening|goodbye)$/.test(said)) return "end";
  if (/^(?:pause|pause (?:voice|listening|microphone))$/.test(said)) return "pause";
  return undefined;
}
