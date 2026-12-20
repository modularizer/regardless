/** Profile-local wording shortcuts. Learned phrases never override the built-in parser. */
import { localAskCard, validateAskCard } from "./home-ask-intent.js";

const maxEntries = 120;
const maxText = 240;
const textbook = new Set("temperature wind rainfall rain snow snowfall lightning gust forecast hourly yesterday tomorrow today history plot show recorded observed measurements weather archived".split(" "));
const protectedWeather = /^(?:hail|sleet|drizzle|showers|precipitation|storm|thunderstorm|frost|ice|freezing|cloud|sunny|clear|humidity|dew|visibility|pressure|heat|cold|maximum|minimum|high|low|gusts|downpour|blizzard|flood|tornado)s?$/;
const safeFinishers = /^(?:please|for me|thanks|thank you|real quick|if you can|by any chance|could you|would you|can you|just)$/;
const sensitiveWord = /^(?:not|never|no|except|unless|only|and|or|less|more|at|least|most|over|under|above|below|before|after|next|last|previous|then|in|to|from|about|is|was|will|percent|foot|inch(?:es)?|day(?:s)?|week(?:s)?|degrees?)$/;
const contextual = /^(?:and\b|but\b|what about\b|how about\b|then\b|same\b)|\b(?:instead|same one|that day|that time|that forecast|this one|those days|earlier answer)\b/i;

function normalize(text) {
  return typeof text === "string" ? text.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g," ")
    .trim().replace(/[?!.,]+$/,"").trim() : "";
}
function canLearn(text) {
  return text.length >= 8 && text.length <= maxText && !contextual.test(text) &&
    !/^\/|^interpret this weather url\b|(?:https?:|@)|\binstead of\b/i.test(text);
}
function equivalent(a, b) {
  if (!a || !b || a.view !== b.view) return false;
  return ["view", "date", "metric", "source", "lead", "path", "location"].every(key => a[key] === b[key]);
}
function reusableSearch(card, question) {
  // Never freeze a relative date the model expanded or cache a model selection.
  return card?.view === "search" && !/^\/web-search\//.test(card.path) && !/\/model-/.test(card.path) &&
    !/\/(?:from|to)\//.test(card.path) &&
    !/\b(?:yesterday|tomorrow|ago|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(question);
}
function distance(a,b) {
  const row = Array.from({length:b.length+1},(_,i)=>i);
  for (let i=0;i<a.length;i++) {
    let diagonal = row[0]++;
    for (let j=0;j<b.length;j++) {
      const prior = row[j+1];
      row[j+1] = Math.min(prior+1, row[j]+1, diagonal+Number(a[i]!==b[j]));
      diagonal = prior;
    }
  }
  return row.at(-1);
}
function learnEdit(original, wording) {
  const a = original.split(" "), b = wording.split(" ");
  let start = 0, end = a.length, finish = b.length;
  while (start < end && start < finish && a[start] === b[start]) start++;
  while (end > start && finish > start && a[end-1] === b[finish-1]) { end--; finish--; }
  const from = a.slice(start,end), to = b.slice(start,finish);
  if (!from.length || from.length > 3 || to.length > 2) return null;
  const left = start ? a[start-1] : "^";
  const right = end < a.length ? a[end] : "$";
  if (left === "^" && right === "$") return null;
  let category;
  if (!to.length && safeFinishers.test(from.join(" "))) category = "filler";
  else if (from.length === 1 && to.length === 1 && textbook.has(to[0]) && !textbook.has(from[0]) &&
    !sensitiveWord.test(from[0]) && !protectedWeather.test(from[0]) && /^[a-z]{4,20}$/.test(from[0])) {
    const d = distance(from[0], to[0]);
    category = d <= 2 ? "spelling" : "synonym";
  }
  return category ? { category, from, to, left, right } : null;
}
function applyEdit(text, edit) {
  const words = text.split(" ");
  for (let at = 0; at <= words.length - edit.from.length; at++) {
    const end = at + edit.from.length;
    if (edit.left !== (at ? words[at-1] : "^") || edit.right !== (end < words.length ? words[end] : "$") ||
      !edit.from.every((word,i) => words[at+i] === word)) continue;
    return words.slice(0,at).concat(edit.to,words.slice(end)).join(" ");
  }
  return null;
}

export function savedWeatherWording(profile, storage) {
  const key = "regardless.ask-wording.v1:" + profile;
  const read = () => {
    try {
      const rows = JSON.parse((storage ?? globalThis.localStorage).getItem(key));
      return Array.isArray(rows) ? rows.slice(0,maxEntries).filter(row =>
        typeof row?.id === "string" && typeof row.scope === "string" && typeof row.text === "string") : [];
    } catch { return []; }
  };
  function write(rows) {
    try { (storage ?? globalThis.localStorage).setItem(key, JSON.stringify(rows.slice(0,maxEntries))); return true; }
    catch { return false; }
  }
  return {
    learn(question, card, rewrite, {today, scope}) {
      const text = normalize(question), wording = normalize(rewrite);
      const clean = validateAskCard(card,today);
      if (!scope || !canLearn(text) || !clean || clean.location || clean.view === "clarify" || clean.view === "forecast") return null;
      const parsedRewrite = canLearn(wording) && wording !== text ? localAskCard(wording,{today}) : null;
      if (parsedRewrite && !equivalent(parsedRewrite,clean)) return null;
      const safeRewrite = parsedRewrite ? wording : null;
      if (!safeRewrite && !reusableSearch(clean,text)) return null;
      const entries = read();
      const existing = entries.find(row => row.scope === scope && row.text === text);
      const id = existing?.id ?? (globalThis.crypto?.randomUUID?.() ?? String(Date.now()));
      const entry = { id, scope, text,
        ...(safeRewrite ? { wording:safeRewrite, edit:learnEdit(text,safeRewrite) } : { card:clean }),
      };
      return write([entry,...entries.filter(row => row.id !== id)]) ? id : null;
    },
    match(question, {today, scope}) {
      const text = normalize(question);
      if (!scope || !canLearn(text)) return null;
      const entries = read().filter(row => row.scope === scope);
      const exact = entries.find(row => row.text === text);
      if (exact) {
        const card = exact.wording ? localAskCard(exact.wording,{today}) : validateAskCard(exact.card,today);
        if (card) return { card, id:exact.id };
      }
      for (const item of entries) {
        const edit = item.edit;
        if (!Array.isArray(edit?.from) || !edit.from.length || !Array.isArray(edit.to)) continue;
        const rewritten = applyEdit(text,edit);
        const card = rewritten && localAskCard(rewritten,{today});
        if (card) return { card, id:item.id };
      }
      return null;
    },
    has(id) { return typeof id === "string" && read().some(row => row.id === id); },
    forget(id) { return write(read().filter(row => row.id !== id)); },
  };
}
