/** Optional local forecast context. These are separate model products, not replacements for any weather run. */
import { airPoints, captureAir } from "../environment/providers.js";
import { distanceKm, getMarineForecast, MarineCoverageError } from "../marine/providers.js";
import { dateInZone, record, shiftDay } from "../weather/model.js";
import { parseWeeklyLocation } from "../weather/location-query.js";
import { homePastWeather } from "./home-weather.js";

type ContextHour = [aqi: number | null, waterC: number | null, wavesM: number | null];
const nearbyMarineRadiusKm = 18;

export async function homeForecastContext(input: unknown, now = new Date()) {
  const place = parseWeeklyLocation(input, now);
  const today = dateInZone(now, place.timezone);
  const kind = record(input).kind;
  if (kind === "observations") {
    const result = await homePastWeather({ ...place, end: today, observationSource: "station", todayObserved: "1" }, now);
    return { observation: result.days.find((day) => "kind" in day && day.kind === "station") ?? null };
  }
  const query = { ...place, date: today };
  const bands = new Map<string, ContextHour[]>();
  const localHour = new Intl.DateTimeFormat("en-GB", { timeZone: place.timezone, hour: "2-digit", hourCycle: "h23" });
  const write = (stamp: string, index: 0 | 1 | 2, value: number | null | undefined) => {
    if (value == null || !Number.isFinite(value)) return;
    const date = dateInZone(stamp, place.timezone);
    if (date < today || date > shiftDay(today, 7)) return;
    const hour = Number(localHour.format(new Date(stamp)));
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return;
    if (!bands.has(date)) bands.set(date, Array.from({ length: 24 }, () => [null, null, null]));
    const row = bands.get(date)![hour]!;
    row[index] = row[index] === null || index === 1 ? value : Math.max(row[index], value);
  };

  if (kind === "air") {
    const saved = await captureAir(query, 4);
    for (let i = 0; i <= 4; i++)
      for (const point of airPoints(saved.body, { ...query, date: shiftDay(today, i) })) write(point.time, 0, point.aqi);
    return { source: "CAMS via Open-Meteo", dates: Object.fromEntries(bands) };
  }
  if (kind === "marine") {
    const result = await getMarineForecast(place).catch((error: unknown) => {
      if (error instanceof MarineCoverageError) return null;
      throw error;
    });
    const series = result?.series;
    // The marine service snaps land coordinates to a sea grid cell. Only display nearby offshore forecasts.
    if (series && distanceKm(series.location, place) <= nearbyMarineRadiusKm) {
      for (const point of series.readings) {
        write(point.validAt, 1, point.seaSurfaceTemperatureC);
        write(point.validAt, 2, point.waveHeightM);
      }
    }
    return { source: "Open-Meteo Marine · offshore model", dates: Object.fromEntries(bands) };
  }
  return { dates: Object.fromEntries(bands) };
}
