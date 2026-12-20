export type PublisherPlace = {
  latitude: number;
  longitude: number;
  timezone: string;
  name?: string;
  region?: string;
  country?: string;
};
export type PublisherRow = {
  date: string;
  high: number;
  low: number;
  windKmh?: number;
  precipitationProbability?: number;
  condition?: string;
};
export type PublisherResult = { rows: PublisherRow[]; label?: string };

const aliases: Record<string, string> = {
  us: "usa",
  usa: "usa",
  "united-states": "usa",
  "united-states-of-america": "usa",
  gb: "uk",
  uk: "uk",
  "united-kingdom": "uk",
  "great-britain": "uk",
};
const countries = [
  ...new Set([
    ...Object.keys(aliases),
    "australia",
    "canada",
    "france",
    "germany",
    "india",
    "japan",
    "mexico",
    "new-zealand",
    "spain",
    "sweden",
    "norway",
    "netherlands",
    "italy",
    "finland",
    "brazil",
    "argentina",
    "ireland",
    "portugal",
    "south-africa",
    "singapore",
    "philippines",
    "poland",
    "switzerland",
    "austria",
    "belgium",
    "denmark",
    "israel",
    "south-korea",
    "indonesia",
    "malaysia",
    "thailand",
    "vietnam",
    "greece",
    "turkey",
    "united-arab-emirates",
    "iceland",
    "kenya",
    "nigeria",
    "egypt",
    "peru",
    "colombia",
    "chile",
  ]),
];
export const publisherSlug = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
export function publisherPlace(place: PublisherPlace) {
  if (
    !place.name ||
    !place.region ||
    !Number.isFinite(place.latitude) ||
    Math.abs(place.latitude) > 90 ||
    !Number.isFinite(place.longitude) ||
    Math.abs(place.longitude) > 180
  )
    return null;
  const components = place.region.split(",").map(publisherSlug).filter(Boolean);
  const countryComponent = place.country ? publisherSlug(place.country) : components.at(-1);
  if (!countryComponent || !countries.includes(countryComponent)) return null;
  const country = aliases[countryComponent] ?? countryComponent;
  const names = place.name.split(",").map(publisherSlug).filter(Boolean);
  const city = names[0];
  const regionParts = [...new Set([...names.slice(1), ...components])].filter((x) => (aliases[x] ?? x) !== country && x !== city);
  // A same-named city in another state is unsafe. Only use locations with a
  // known admin area; city countries can use a repeated city/country region.
  if (!city || city.length > 80 || (!regionParts.length && !["singapore"].includes(country))) return null;
  return { city, regionParts, country };
}
export function timeanddatePage(place: PublisherPlace): URL | null {
  const p = publisherPlace(place);
  return p ? new URL("https://www.timeanddate.com/weather/" + p.country + "/" + p.city + "/ext") : null;
}
const entities: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  quot: '"',
  apos: "'",
  deg: "°",
  minus: "−",
  ndash: "–",
  eacute: "é",
  ouml: "ö",
  uuml: "ü",
  aacute: "á",
  auml: "ä",
  ntilde: "ñ",
  ccedil: "ç",
  agrave: "à",
  ecirc: "ê",
  oslash: "ø",
  aring: "å",
};
export const publicText = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#(?:x[\da-f]+|\d+)|\w+);/gi, (whole, value: string) => {
      if (value[0] !== "#") return entities[value] ?? whole;
      const cp = value[1]?.toLowerCase() === "x" ? parseInt(value.slice(2), 16) : Number(value.slice(1));
      return cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : whole;
    })
    .replace(/\s+/g, " ")
    .trim();
export const monthNumber = (month: string) =>
  ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(month.toLowerCase().slice(0, 3));
export function dateAt(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month, day));
  return year >= 2000 && year < 2200 && month >= 0 && date.getUTCMonth() === month && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}
export function localDay(now: Date, timeZone: string): string | null {
  try {
    const obj = Object.fromEntries(
      new Intl.DateTimeFormat("en", { year: "numeric", month: "2-digit", day: "2-digit", timeZone })
        .formatToParts(now)
        .map((p) => [p.type, p.value]),
    );
    return obj.year + "-" + obj.month + "-" + obj.day;
  } catch {
    return null;
  }
}
const decimal = (v: number) => Math.round(v * 1000) / 1000;
export const temperatureC = (v: number, unit: string) => (unit.toUpperCase() === "F" ? decimal(((v - 32) * 5) / 9) : v);
export function windSpeed(value: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)\s*(km\s*\/\s*h|mph)\b/i.exec(value);
  return m ? decimal(Number(m[1]) * (/mph/i.test(m[2] ?? "") ? 1.609344 : 1)) : undefined;
}
export function parseTimeanddate(html: string, place: PublisherPlace, now = new Date()): PublisherResult | null {
  const p = publisherPlace(place);
  const today = localDay(now, place.timezone);
  if (!p || !today) return null;
  const heading = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)]
    .map((m) => publicText(m[1] ?? ""))
    .find((x) => /^2 Week Extended Forecast in /i.test(x))
    ?.replace(/^2 Week Extended Forecast in /i, "");
  if (!heading) return null;
  const parts = heading.split(",").map(publisherSlug);
  const end = parts.at(-1) ?? "";
  if (parts[0] !== p.city || (aliases[end] ?? end) !== p.country || p.regionParts.some((r) => !parts.slice(1, -1).includes(r)))
    return null;
  const table = /<table\b[^>]*\bid\s*=\s*["']?wt-ext\b[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1];
  if (!table) return null;
  const footer = /<tfoot\b[^>]*>([\s\S]*?)<\/tfoot>/i.exec(table)?.[1];
  const stamp = /Updated\s+\w+,\s+(?:([a-z]+)\s+(\d{1,2}),?|(\d{1,2})\s+([a-z]+),?)\s+(\d{4})/i.exec(publicText(footer ?? ""));
  if (!stamp) return null;
  const year = Number(stamp[5]),
    anchorMonth = monthNumber(stamp[1] ?? stamp[4] ?? "");
  const issue = dateAt(year, anchorMonth, Number(stamp[2] ?? stamp[3]));
  if (!issue || Math.abs(Date.parse(today) - Date.parse(issue)) > 86400000) return null;
  const rows: PublisherRow[] = [];
  for (const tr of (table.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i)?.[1] ?? table).matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = Array.from((tr[1] ?? "").matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi), (cell) => publicText(cell[1] ?? ""));
    if (cells.length !== 13) continue;
    const dm = /\b(?:([a-z]{3,9})\s+(\d{1,2})|(\d{1,2})\s+([a-z]{3,9}))$/i.exec(cells[0] ?? "");
    const pair = /^([-−]?\d+(?:\.\d+)?)\s*\/\s*([-−]?\d+(?:\.\d+)?)\s*°\s*([CF])$/i.exec(cells[2] ?? "");
    if (!dm || !pair) continue;
    const month = monthNumber(dm[1] ?? dm[4] ?? "");
    const date = dateAt(month < anchorMonth - 6 ? year + 1 : month > anchorMonth + 6 ? year - 1 : year, month, Number(dm[2] ?? dm[3]));
    const high = temperatureC(Number((pair[1] ?? "").replace("−", "-")), pair[3] ?? ""),
      low = temperatureC(Number((pair[2] ?? "").replace("−", "-")), pair[3] ?? "");
    if (
      !date ||
      date < today ||
      Date.parse(date) - Date.parse(today) > 15 * 86400000 ||
      low > high ||
      rows.some((r) => r.date === date)
    )
      continue;
    const windKmh = windSpeed(cells[5] ?? ""),
      probability = /^(\d{1,3})\s*%$/.exec(cells[8] ?? ""),
      precipitationProbability = probability && Number(probability[1]) <= 100 ? Number(probability[1]) : undefined;
    rows.push({
      date,
      high,
      low,
      ...(windKmh === undefined ? {} : { windKmh }),
      ...(precipitationProbability === undefined ? {} : { precipitationProbability }),
      ...(cells[3] ? { condition: cells[3].slice(0, 160) } : {}),
    });
  }
  return rows.length ? { rows: rows.sort((a, b) => a.date.localeCompare(b.date)), label: heading } : null;
}
