/** The static build uses the keyless Wikipedia reference API and its own IndexedDB archive. */
import { cleanAskLanguage } from "../../public/home-ask-language.js";
import { items, record } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";

export async function searchHomePublic(input: unknown) {
  const raw = record(input).query, query = cleanAskLanguage(raw);
  if (typeof raw !== "string" || query.length < 2 || query.length > 120 || !/^[\p{L}\p{M}\d .,'-]+$/u.test(query) ||
    /\b\d{1,6}\s+[\p{L}\d .'-]+\b(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr)\b/iu.test(query)) return { status:"invalid" } as const;
  try {
    const response = await getSource(sourceURL("https://en.wikipedia.org/w/api.php", {
      action:"query", list:"search", srsearch:query, srnamespace:0, srlimit:5, format:"json", origin:"*",
    }), 24 * 3_600_000, { timeout:8000, maxBytes:140_000, accept:"application/json" });
    const entries = items(record(record(JSON.parse(response.body)).query).search).slice(0,5);
    return { status:"ready", query, sources:[{ label:"Wikipedia",status:"ok" }], results:entries.flatMap(item => {
      const { pageid, title } = record(item);
      return typeof pageid === "number" && Number.isSafeInteger(pageid) && pageid > 0 && typeof title === "string" ?
        [{ title:cleanAskLanguage(title).slice(0,200), url:"https://en.wikipedia.org/?curid=" + pageid, source:"Wikipedia", kind:"reference" }] : [];
    }) } as const;
  } catch { return { status:"unavailable" } as const; }
}
