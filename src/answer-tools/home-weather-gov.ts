/** Home adapter for NOAA/NWS published hourly forecasts. Never substitute a numerical model. */
import { forecastSkyLight } from "../astronomy/day.js";
import type { Condition } from "../weather/conditions.js";
import { WeeklyForecastEvolutionError, type ForecastLocation } from "../weather/location-query.js";
import { dateInZone, items, record, shiftDay } from "../weather/model.js";
import { nwsForecastUrl, parseNws, readNws } from "../weather/nws.js";
import { browserOfflineArchive, getProviderCapturesByDate, providerDatabase } from "../weather/provider-archive.js";
import { localHourlyStarts, type ForecastHour, type ForecastHourly } from "./forecast-periods.js";

export const homeNwsSource = "weather-gov";
export const homeNwsLabel = "Weather.gov";
type Sample = ReturnType<typeof parseNws>["points"][number];
type Snapshot = { retrievedAt: string; body: string | Uint8Array };
const hourMs = 3_600_000;

export function publisherCondition(value: unknown, daylight?: unknown): Condition | null {
  if (typeof value !== "string") return null;
  const text = value.toLowerCase();
  if (text.includes("thunder")) return text.includes("snow") ? "thunderSnow" : "thunder";
  if (/sleet|ice pellet|wintry mix/.test(text)) return "sleet";
  if (/freezing rain/.test(text)) return "freezingRain";
  if (/freezing drizzle/.test(text)) return "freezingDrizzle";
  if (/snow showers/.test(text)) return "snowShowers";
  if (/heavy snow/.test(text)) return "heavySnow";
  if (/snow|flurries/.test(text)) return "snow";
  if (/heavy rain/.test(text)) return "heavyRain";
  if (/rain showers/.test(text)) return "showers";
  if (/rain/.test(text)) return "rain";
  if (/drizzle/.test(text)) return "drizzle";
  if (/fog/.test(text)) return "fog";
  if (/partly cloudy|partly sunny/.test(text)) return daylight === "night" ? "partlyCloudyNight" : "partlyCloudy";
  if (/cloudy|overcast/.test(text)) return "overcast";
  if (/mostly sunny|mostly clear/.test(text)) return daylight === "night" ? "night" : "mostlyClear";
  if (/sunny|clear/.test(text)) return daylight === "night" ? "night" : "clear";
  return null;
}

export function readNwsHomeHours(raw: Snapshot["body"]) {
  const body = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
  const parsed = parseNws(body, "temperature_2m");
  const forecastText = new Map(
    items(parsed.periods).flatMap((period) => {
      const value = record(period);
      const stamp = typeof value.startTime === "string" ? Date.parse(value.startTime) : NaN;
      return Number.isFinite(stamp) ? [[new Date(stamp).toISOString(), value.shortForecast] as const] : [];
    }),
  );
  const hours = new Map(
    parsed.points.map(
      (point: Sample) =>
        [
          point.time,
          {
            time: point.time,
            temperature: point.value,
            windKmh: point.weather?.windKmh ?? null,
            condition: publisherCondition(forecastText.get(point.time), point.weather?.daylight),
            windFromDegrees: point.weather?.windFromDegrees ?? null,
            precipitationProbability: point.weather?.precipitationProbability ?? null,
            gustKmh: null,
            rainMm: null,
            snowfallCm: null,
            precipitationMm: null,
            snowDepthMm: null,
            visibilityKm: null,
          },
        ] as const,
    ),
  );
  return { hours, issuedAt: parsed.issuedAt };
}
type HomeHour = ReturnType<typeof readNwsHomeHours>["hours"] extends Map<string, infer T> ? T : never;

function summarize(hours: readonly (HomeHour | undefined)[]) {
  const temperatures = hours.flatMap((hour) => (hour?.temperature == null ? [] : [hour.temperature]));
  const winds = hours.flatMap((hour) => (hour?.windKmh == null ? [] : [hour.windKmh]));
  const counts = new Map<Condition, number>();
  for (const point of hours) if (point?.condition) counts.set(point.condition, (counts.get(point.condition) ?? 0) + 1);
  const condition = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    high: temperatures.length ? Math.max(...temperatures) : null,
    low: temperatures.length ? Math.min(...temperatures) : null,
    windKmh: winds.length ? Math.max(...winds) : null,
    condition,
    gustKmh: null,
    rainMm: null,
    snowfallCm: null,
    snowAccumulationMm: null,
    precipitationMm: null,
    recap: { condition, windKmh: winds.length ? Math.max(...winds) : null, gustKmh: null },
  };
}
function slots(hours: readonly (HomeHour | undefined)[]): ForecastHourly {
  return hours.map((point): ForecastHour => [point?.temperature ?? null, null, null, point?.windKmh ?? null]);
}
function dayOf(hours: Map<string, HomeHour>, date: string, zone: string) {
  const points = localHourlyStarts(date, zone).map((key) => hours.get(key));
  if (!points.some(Boolean)) return null;
  return { date, ...summarize(points), hourly: slots(points), source: homeNwsLabel };
}
function localTime(stamp: string, zone: string) {
  const instant = new Date(stamp);
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  return dateInZone(instant, zone) + "T" + formatter.format(instant);
}
function requireHost() {
  if (browserOfflineArchive) throw new WeeklyForecastEvolutionError("Weather.gov forecast is available in the hosted app only.");
}
export async function homeNwsForecast(place: ForecastLocation, now: Date) {
  requireHost();
  const response = await readNws(place);
  const { hours, issuedAt } = readNwsHomeHours(response.body);
  const first = dateInZone(now, place.timezone);
  const days = Array.from({ length: 11 }, (_, i) => shiftDay(first, i)).flatMap((date) => {
    const data = dayOf(hours, date, place.timezone);
    if (!data) return [];
    let sky;
    try {
      sky = forecastSkyLight({ ...place, date });
    } catch {
      sky = {};
    }
    return [{ ...data, issuedAt, ...sky }];
  });
  return {
    source: homeNwsLabel,
    stale: response.stale === true,
    retrievedAt: response.retrievedAt,
    terrainElevationM: null,
    // The hourly prediction is not a station observation or current-conditions product.
    current: { time: null, temperature: null, apparentTemperature: null, windKmh: null, gustKmh: null, condition: null, daylight: null },
    days,
    hours: [...hours.values()].map((point) => ({ ...point, time: localTime(point.time, place.timezone) })),
  };
}

/** The day offset records when the archive obtained a forecast, never a model-run time. */
export function capturedNwsHomeDays(captures: readonly Snapshot[], dates: readonly string[], zone: string, now: Date) {
  const byDate = new Map<string, ReturnType<typeof readNwsHomeHours> & { retrievedAt: string }>();
  for (const item of [...captures].sort((a, b) => a.retrievedAt.localeCompare(b.retrievedAt))) {
    const retrieved = Date.parse(item.retrievedAt);
    if (!Number.isFinite(retrieved) || retrieved > +now) continue;
    try {
      const parsed = readNwsHomeHours(item.body);
      if (!parsed.hours.size || (parsed.issuedAt && Date.parse(parsed.issuedAt) > retrieved)) continue;
      byDate.set(dateInZone(new Date(retrieved), zone), { ...parsed, retrievedAt: item.retrievedAt });
    } catch {
      // A malformed saved body cannot stand in for a valid historical prediction.
    }
  }
  return Array.from({ length: 10 }, (_, i) => {
    const lead = i + 1;
    const days = dates.flatMap((date) => {
      const snapshot = byDate.get(shiftDay(date, -lead));
      if (!snapshot) return [];
      const day = dayOf(snapshot.hours, date, zone);
      return day ? [{ ...day, capturedAt: snapshot.retrievedAt, issuedAt: snapshot.issuedAt }] : [];
    });
    return { lead, days };
  });
}
export async function readNwsHomeHistory(place: ForecastLocation, dates: readonly string[], now: Date) {
  requireHost();
  if (!dates.length) return [];
  const first = shiftDay(dates[0]!, -10),
    last = [shiftDay(dates.at(-1)!, -1), dateInZone(now, place.timezone)].sort()[0]!;
  if (first > last) return [];
  // Reuse the same immutable source receipts written by normal dashboard reads and archive:collect --weather-gov.
  const url = await nwsForecastUrl(place);
  const captures = await getProviderCapturesByDate(providerDatabase(), url, place.timezone, first, last);
  return capturedNwsHomeDays(captures, dates, place.timezone, now);
}
