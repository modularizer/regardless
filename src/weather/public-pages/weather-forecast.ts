export interface Place {
  latitude: number;
  longitude: number;
  timezone: string;
  name?: string;
  region?: string;
}
type Day = { date: string; high: number; low: number; windKmh?: number; condition?: string };

export function page(place: Place): URL | null {
  const slug = place.name
    ?.trim()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/['’]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug || slug.length > 90) return null;
  return new URL("https://www.weather-forecast.com/locations/" + slug + "/forecasts/latest");
}

function attr(html: string | undefined, key: string): string | undefined {
  return html?.match(new RegExp("\\s" + key + '="([^"]*)"', "i"))?.[1];
}
function numeric(raw: string | undefined, min: number, max: number): number | undefined {
  if (!raw || !/^-?\d+(?:\.\d+)?$/.test(raw)) return;
  const value = Number(raw);
  if (value >= min && value <= max) return value;
}
function closeEnough(place: Place, latitude: number, longitude: number): boolean {
  if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) return false;
  const rad = Math.PI / 180;
  const a =
    Math.sin(((latitude - place.latitude) * rad) / 2) ** 2 +
    Math.cos(place.latitude * rad) * Math.cos(latitude * rad) * Math.sin(((longitude - place.longitude) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, a)))) <= 12;
}
function cells(table: string, row: string) {
  const data = table.match(new RegExp('<tr\\b[^>]*\\sdata-row="' + row + '"[^>]*>([\\s\\S]*?)</tr>', "i"))?.[1];
  return data ? [...data.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)] : [];
}

export function parse(html: string, place: Place, at: Date): { rows: Day[]; label?: string } | null {
  if (html.length > 1_500_000) return null;
  const geo = html.match(
    /<span\s+class="geo">\s*<span\s+class="latitude"\s+title="([^"]+)"[^>]*>[^<]*<\/span>\s*<span\s+class="longitude"\s+title="([^"]+)"/i,
  );
  const lat = numeric(geo?.[1], -90, 90);
  const lon = numeric(geo?.[2], -180, 180);
  if (lat === undefined || lon === undefined || !closeEnough(place, lat, lon)) return null;
  const table = html.match(
    /<table\s+class="forecast-table__table forecast-table__table--content[^"]*"[^>]*>([\s\S]+?)<\/table>/i,
  )?.[1];
  if (!table) return null;

  let today: string;
  try {
    const fields = new Intl.DateTimeFormat("en-US", {
      timeZone: place.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(at);
    today = ["year", "month", "day"].map((type) => fields.find((field) => field.type === type)?.value).join("-");
  } catch {
    return null;
  }
  const base = Date.parse(today + "T00:00:00Z");
  if (!Number.isFinite(base)) return null;
  const dayCells = cells(table, "days");
  if (dayCells.length < 2 || dayCells.length > 18) return null;
  const hi = cells(table, "temperature-max");
  const lo = cells(table, "temperature-min");
  const wind = cells(table, "wind");
  const weather = cells(table, "weather");
  const rows: Day[] = [];
  let offset = 0;
  let previous: string | undefined;
  for (const day of dayCells) {
    const date = attr(day[1], "data-date");
    const width = numeric(attr(day[1], "colspan"), 1, 4);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !width || !Number.isInteger(width) || (previous && date <= previous))
      return null;
    const timestamp = Date.parse(date + "T00:00:00Z");
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return null;
    previous = date;
    const high = hi.slice(offset, offset + width).map((cell) => numeric(attr(cell[2], "data-value"), -100, 70));
    const low = lo.slice(offset, offset + width).map((cell) => numeric(attr(cell[2], "data-value"), -100, 70));
    const speeds = wind.slice(offset, offset + width).flatMap((cell) => {
      const speed = numeric(attr(cell[2], "data-speed"), 0, 350);
      return speed === undefined ? [] : [speed];
    });
    const condition =
      weather
        .slice(offset, offset + width)
        .map((cell) => attr(cell[2], "alt"))
        .find((label) => label && /^[\w /-]{2,35}$/.test(label) && /rain|snow|drizzle|thunder|sleet/.test(label)) ??
      weather
        .slice(offset, offset + width)
        .map((cell) => attr(cell[2], "alt"))
        .find((label) => label && /^[\w /-]{2,35}$/.test(label));
    offset += width;
    if (timestamp < base || timestamp > base + 16 * 86400_000) continue;
    if (high.length !== width || low.length !== width || high.some((v) => v === undefined) || low.some((v) => v === undefined))
      continue;
    const dayHigh = Math.max(...(high as number[])),
      dayLow = Math.min(...(low as number[]));
    if (dayHigh < dayLow) continue;
    rows.push({
      date,
      high: dayHigh,
      low: dayLow,
      ...(speeds.length ? { windKmh: Math.max(...speeds) } : {}),
      ...(condition ? { condition } : {}),
    });
  }
  if (
    offset !== hi.length ||
    offset !== lo.length ||
    rows.length < 2 ||
    !rows[0] ||
    rows[0].date > new Date(base + 86400_000).toISOString().slice(0, 10)
  )
    return null;
  return { rows, ...(place.name ? { label: place.name } : {}) };
}
