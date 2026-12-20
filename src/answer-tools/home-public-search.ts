/** Scoped, read-only public search. Model text is a query, never an outbound URL. */
import { getSource, sourceURL } from "../weather/upstream.js";
import { items, record } from "../weather/model.js";
import { discoverPublicWeather } from "../weather-reports/discovery.js";
import { cleanAskLanguage } from "../../public/home-ask-language.js";

const starts: number[] = [];
let pending = 0;
export function publicAskLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !/\.[a-z]{2,}$/i.test(url.hostname) || /\.(?:localhost|local|internal|test|invalid|lan|home)$/i.test(url.hostname)) return null;
    return url.href;
  } catch { return null; }
}
const clean = (value:unknown, limit:number) => cleanAskLanguage(value).slice(0, limit);
export async function searchHomePublic(input: unknown) {
  const data = record(input), raw = data.query;
  if (typeof raw !== "string" || raw.trim().length < 2 || raw.length > 120 || !/^[\p{L}\p{M}\d .,'-]+$/u.test(raw) ||
      Object.keys(data).some(key => key !== "query")) return { status:"invalid" } as const;
  const query = cleanAskLanguage(raw).replace(/\s+/g, " "), now = Date.now();
  if (query.length < 2 || /\b\d{1,6}\s+[\p{L}\d .'-]+\b(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr)\b/iu.test(query))
    return { status:"invalid" } as const;
  while (starts[0] !== undefined && starts[0] <= now - 60_000) starts.shift();
  if (pending >= 3 || starts.length >= 12) return { status:"busy" } as const;
  pending++;
  starts.push(now);
  try {
    const token = process.env.REGARDLESS_BRAVE_SEARCH_API_KEY?.trim();
    const [articles, reports, web] = await Promise.allSettled([
      getSource(sourceURL("https://en.wikipedia.org/w/rest.php/v1/search/page", { q:query, limit:3 }), 24 * 3_600_000,
        { maxBytes:160_000, timeout:8_000, accept:"application/json" }).then(receipt => items(record(JSON.parse(receipt.body)).pages).slice(0, 3)),
      discoverPublicWeather({ query, limit:5 }),
      token ? getSource(sourceURL("https://api.search.brave.com/res/v1/web/search", { q:query, count:5, safesearch:"strict" }),
        6 * 3_600_000, { maxBytes:220_000, timeout:8000, accept:"application/json", braveSearchToken:token })
        .then(receipt => items(record(record(JSON.parse(receipt.body)).web).results).slice(0,5)) : Promise.resolve([]),
    ]);
    const references = articles.status === "fulfilled" ? articles.value.flatMap(value => {
      const { id, title, description } = record(value);
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1 || !clean(title, 200)) return [];
      return [{title:clean(title, 200), description:clean(description, 240), url:"https://en.wikipedia.org/?curid=" + id,
        source:"Wikipedia", kind:"reference" as const}];
    }) : [];
    const publicReports = reports.status === "fulfilled" ? reports.value.reports.flatMap(report => {
      const url = publicAskLink(report.url), title = clean(report.title, 200);
      return url && title ? [{title, description:clean(report.snippet, 240), url, source:clean(report.sourceLabel, 80), kind:"unverified-report" as const}] : [];
    }) : [];
    const webPages = web.status === "fulfilled" ? web.value.flatMap(value => {
      const page = record(value), url = publicAskLink(page.url), title = clean(page.title, 200);
      return url && title ? [{ title, url, description:clean(page.description, 240), source:"Brave Search", kind:"reference" as const }] : [];
    }) : [];
    const sources = [
      ...(token ? [{ label:"Brave Search", status:web.status === "fulfilled" ? "ok" : "unavailable" }] : []),
      { label:"Wikipedia", status: articles.status === "fulfilled" ? "ok" : "unavailable" },
      ...(reports.status === "fulfilled" ? reports.value.sources.map(source => ({label:source.label, status:source.status})) : [{label:"Public weather reports", status:"unavailable"}]),
    ];
    if (!sources.some(source => source.status === "ok")) return { status:"unavailable" } as const;
    const results = [...new Map([...webPages, ...references, ...publicReports].map(row => [row.url, row])).values()].slice(0, 6);
    return { status:"ready", query, results, sources } as const;
  } finally { pending--; }
}
