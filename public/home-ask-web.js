import { cleanAskLanguage } from "./home-ask-language.js";

export const askWebTail = String.raw`/web-search/[a-z0-9]+(?:-[a-z0-9]+)*/?$`;

export function parseAskWeb(path) {
  if (typeof path !== "string" || path.length > 132 || !new RegExp("^" + askWebTail, "i").test(path)) return null;
  const query = cleanAskLanguage(path.split("/")[2].replaceAll("-", " "));
  return query.length >= 2 ? { web:true, title:"Public web sources", query } : null;
}

export function localAskWeb(text) {
  const match = /^(?:search(?: the)? (?:web|internet)(?:\s+for)?|(?:web|internet) search)\s*[:—-]?\s+(.+)$/i.exec(text);
  if (!match) return null;
  const cleaned = cleanAskLanguage(match[1]).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  if (/https?:|@|\b\d{1,6}\s+[a-z\d .'-]+\b(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr)\b/i.test(cleaned)) return null;
  const slug = cleaned.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const path = "/web-search/" + slug;
  return parseAskWeb(path) ? {view:"search",path} : null;
}

export function webCitationLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      /\.[a-z]{2,}$/i.test(url.hostname) && !/\.(?:localhost|local|internal|test|invalid|lan|home)$/i.test(url.hostname) ? url.href : null;
  } catch { return null; }
}
