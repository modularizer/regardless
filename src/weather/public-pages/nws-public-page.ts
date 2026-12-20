type Place = { latitude: number; longitude: number; timezone: string; name?: string; region?: string };
type Day = {
  date: string;
  high: number | null;
  low: number | null;
  windKmh?: number | null;
  precipitationProbability?: number | null;
  condition?: string | null;
};

const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const dailyMs = 86400000;
const fToC = (f: number) => Math.round((((f - 32) * 5) / 9) * 10) / 10;

export function nwsPublicPage(place: Place): URL | null {
  const { latitude, longitude } = place;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const inBox = (south: number, north: number, west: number, east: number) =>
    latitude >= south && latitude <= north && longitude >= west && longitude <= east;
  // Coarse coverage bounds, not a country test. MapClick decides whether there is a point forecast.
  if (
    !(
      inBox(24, 50, -125, -66) ||
      inBox(50, 72, -180, -129) ||
      inBox(50, 55, 170, 180) ||
      inBox(18, 23, -161, -154) ||
      inBox(17, 20, -68, -64) ||
      inBox(13, 21, 143, 147) ||
      inBox(-15, -10, -172, -168)
    )
  )
    return null;
  const url = new URL("https://forecast.weather.gov/MapClick.php");
  url.search = new URLSearchParams({ lat: latitude.toFixed(4), lon: longitude.toFixed(4), unit: "0", lg: "english" }).toString();
  return url;
}

function plain(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:nbsp|#160|#xa0);/gi, " ")
    .replace(/&(?:deg|#176|#xb0);/gi, "°")
    .replace(/&(?:amp|#38);/gi, "&")
    .replace(/&(?:quot|#34);/gi, '"')
    .replace(/&(?:apos|#39);/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function paragraph(block: string, className: string): string {
  const tags = block.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p\s*>/gi);
  for (const [, attributes, body] of tags) {
    const classes = /\bclass\s*=\s*(["'])(.*?)\1/i.exec(attributes ?? "")?.[2]?.split(/\s+/);
    if (classes?.includes(className)) return plain(body ?? "");
  }
  return "";
}

function localDate(at: Date | string, timezone: string): number {
  const date = at instanceof Date ? at : new Date(at);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"));
}

function forecastValidDate(html: string): number | null {
  // This is the start of the forecast validity window, not the station observation time
  // or the publication timestamp (which is sometimes the previous evening).
  const start = html.match(/Forecast Valid\s*:\s*<\/[^>]+>([\s\S]{0,400})/i);
  const date = start?.[1] && plain(start[1]).match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2}),\s*(\d{4})\b/i);
  if (!date || !date[1] || !date[2] || !date[3]) return null;
  const result = Date.UTC(+date[3], months.indexOf(date[1].toLowerCase()), +date[2]);
  return Number.isFinite(result) ? result : null;
}

export function parseNwsPublicPage(html: string, place: Place, at: Date | string): { rows: Day[]; label?: string } | null {
  if (!/\bid\s*=\s*["']seven-day-forecast-container["']/i.test(html)) return null;
  let now: number;
  try {
    now = localDate(at, place.timezone);
  } catch {
    return null;
  }
  const valid = forecastValidDate(html);
  if (valid !== null && (valid < now - dailyMs || valid > now)) return null;
  const anchor = valid ?? now;
  const rows = new Map<number, Day>();
  let lastDate = anchor;
  let nightOnLastDate = false;
  const marker = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\btombstone-container\b[^"']*["'][^>]*>/gi;
  const cards = [...html.matchAll(marker)].slice(0, 20);
  for (const [i, card] of cards.entries()) {
    const index = card.index;
    if (index === undefined) continue;
    const block = html.slice(index + (card[0]?.length ?? 0), cards[i + 1]?.index ?? index + 5000);
    const period = paragraph(block, "period-name").toLowerCase();
    // "Overnight" is the tail of an already-started night; the page doesn’t say
    // whether it is before or after local midnight, so don't assign its low.
    if (period === "overnight" || !period) continue;
    const namedDay = weekdays.indexOf(period.replace(/ night$/, ""));
    const isNight = period === "tonight" || period === "this evening" || (namedDay >= 0 && period.endsWith(" night"));
    const isRelative = /^(today|this morning|this afternoon|late afternoon|this evening|tonight)$/.test(period);
    if (namedDay < 0 && !isRelative) continue;
    const earliestDay = lastDate + (nightOnLastDate && !isNight ? dailyMs : 0);
    const date = namedDay < 0 ? anchor : earliestDay + ((namedDay - new Date(earliestDay).getUTCDay() + 7) % 7) * dailyMs;
    if (date < earliestDay || date > anchor + 7 * dailyMs) continue;
    lastDate = date;
    nightOnLastDate = isNight;
    if (date < now) continue;
    const iso = new Date(date).toISOString().slice(0, 10);
    const row: Day = rows.get(date) ?? { date: iso, high: null, low: null };
    const headline = paragraph(block, "short-desc");
    const tempHigh = paragraph(block, "temp-high").match(/\bHigh:\s*(-?\d+(?:\.\d+)?)\s*°\s*F\b/i);
    const tempLow = paragraph(block, "temp-low").match(/\bLow:\s*(-?\d+(?:\.\d+)?)\s*°\s*F\b/i);
    if (isNight && tempLow?.[1]) row.low = fToC(+tempLow[1]);
    if (!isNight && tempHigh?.[1]) row.high = fToC(+tempHigh[1]);
    if (headline && (!isNight || !row.condition)) row.condition = headline;
    // Only read the forecast narrative embedded in this card, not the nearby
    // observation or the icon’s precipitation label.
    const detail = plain(block.match(/<img\b[^>]*\btitle\s*=\s*(["'])(.*?)\1/i)?.[2] ?? "");
    const chance = detail.match(/Chance of precipitation is\s+(\d{1,3})\s*%/i);
    if (chance?.[1] && +chance[1] <= 100) row.precipitationProbability = Math.max(row.precipitationProbability ?? 0, +chance[1]);
    const wind = detail.match(/\bwind(?:\s+becoming\s+[a-z ]+)?\s+(?:around\s+)?(?:\d+\s+to\s+)?(\d+)\s*mph\b/i);
    if (wind?.[1]) row.windKmh = Math.max(row.windKmh ?? 0, Math.round(+wind[1] * 16.09344) / 10);
    rows.set(date, row);
  }
  const populated = [...rows.values()].filter((row) => row.high !== null || row.low !== null || row.condition);
  if (!populated.length) return null;
  const location = html.match(/\bid\s*=\s*["']seven-day-forecast-container["'][^>]*>[\s\S]{0,750}?<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
  return { rows: populated, ...(location?.[1] ? { label: plain(location[1]) } : {}) };
}
