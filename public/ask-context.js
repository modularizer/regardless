// Small deterministic conversational shortcuts. Anything ambiguous goes to the ordinary question parser.
const words = new Map(
  Object.entries({
    zero: 0,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    thirteen: 13,
    fourteen: 14,
  }),
);
const datePhrase = /(?:\d{4}-\d\d-\d\d|yesterday|today|tomorrow|(?:\d{1,4}|[a-z]+)\s+days? ago)/i;
function day(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return undefined;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value ? parsed : undefined;
}
function count(value) {
  return /^\d+$/.test(value) ? Number(value) : words.get(value.toLowerCase());
}
export function askCalendarDate(text, today) {
  if (typeof text !== "string") return undefined;
  const normalized = text
    .trim()
    .replace(/[?.!]$/, "")
    .toLowerCase();
  const matches = [...normalized.matchAll(new RegExp("\\b" + datePhrase.source + "\\b", "gi"))];
  if (matches.length !== 1) return undefined;
  const value = matches[0][0];
  if (/^\d{4}-/.test(value)) return day(value) ? value : undefined;
  const anchor = day(today);
  if (!anchor) return undefined;
  const ago = /^(\w+)\s+days? ago$/.exec(value);
  const offset = value === "yesterday" ? -1 : value === "today" ? 0 : value === "tomorrow" ? 1 : ago ? -count(ago[1]) : NaN;
  if (!Number.isFinite(offset)) return undefined;
  anchor.setUTCDate(anchor.getUTCDate() + offset);
  const result = anchor.toISOString().slice(0, 10);
  return day(result) ? result : undefined;
}
export function resolveFollowup(text, last, today) {
  const original = { text };
  if (typeof text !== "string" || !last) return original;
  const wordsOnly = text
    .trim()
    .replace(/[?!.]+$/, "")
    .toLowerCase();
  // "What about …" is not enough by itself: the remaining phrase must be exclusively a lead or date.
  const tail = wordsOnly.replace(/^(?:(?:what|how) about|and|same for|same on)\s+/, "");
  if (last.mode === "snow") {
    const lead = /^(\d{1,2}|[a-z]+)\s+days?\s+(?:out|ahead)$/.exec(tail);
    const leadDays = lead ? count(lead[1]) : undefined;
    return leadDays >= 1 && leadDays <= 7 ? { text, mode: "snow", leadDays } : original;
  }
  const qualifier = /^same\s+thing\s+(?:on|for)\s+/.test(tail)
    ? tail.replace(/^same\s+thing\s+(?:on|for)\s+/, "")
    : tail.replace(/^(?:on|for)\s+/, "");
  const explicitDate = new RegExp("^" + datePhrase.source + "$", "i").test(qualifier);
  const date = explicitDate ? askCalendarDate(qualifier, today) : undefined;
  if (date && last.mode === "history" && last.filters && typeof last.filters.metric === "string") {
    if (day(today) && date >= today) return original;
    return { text, mode: "history", date, filters: { ...last.filters, date } };
  }
  if (date && (last.mode === "sky" || last.mode === "aurora") && typeof last.text === "string") {
    const topic = /\b(sunrise|sunset|moonrise|moonset|moon phase|moon|aurora|northern lights)\b/i.test(last.text);
    if (topic) {
      const prior = last.text
        .replace(/\s*\b(?:on\s+|for\s+)?(?:\d{4}-\d\d-\d\d|yesterday|today|tomorrow|(?:\d{1,4}|[a-z]+)\s+days? ago)\b/gi, "")
        .replace(/[?!.]+$/, "")
        .trim();
      return { text: prior + " on " + date, mode: last.mode, date };
    }
  }
  return original;
}
