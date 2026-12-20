/** Supply today's forecast for the same selected place when no temperature was entered. */
import { dateInZone } from "../weather/model.js";
import { exploreDay } from "../weather/explore.js";
import { OutfitInputError, type evaluateOutfit } from "./outfit-domain.js";

export class OutfitWeatherUnavailable extends Error {
  readonly status = 503;
}
export function closestForecast(day: Awaited<ReturnType<typeof exploreDay>>, now: Date) {
  // Prefer an actual published forecast; other available models remain attributed individually.
  const ordering = (id: string) => (id === "weather-gov" || id === "nws-hourly" ? 0 : id === "met" ? 1 : 2);
  const rows = day.series
    .flatMap((series) => {
      if (series.kind === "station" || series.kind === "reanalysis") return [];
      const points = series.points
        .filter((p) => p.value !== null && Number.isFinite(p.value) && Math.abs(Date.parse(p.time) - +now) <= 90 * 60_000)
        .sort((a, b) => Math.abs(Date.parse(a.time) - +now) - Math.abs(Date.parse(b.time) - +now));
      const point = points[0];
      return point ? [{ source: series.id, label: series.label, validAt: point.time, value: point.value }] : [];
    })
    .sort(
      (a, b) => ordering(a.source) - ordering(b.source) || Math.abs(Date.parse(a.validAt) - +now) - Math.abs(Date.parse(b.validAt) - +now),
    );
  return rows[0];
}

export async function outfitAnswerWith(input: unknown, suggest: (value: unknown) => Promise<ReturnType<typeof evaluateOutfit>>, now = new Date(), load = exploreDay) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new OutfitInputError("Choose a place and temperature.");
  const p = input as Record<string, unknown>;
  if (
    Object.keys(p).some(
      (key) => !["latitude", "longitude", "timezone", "temperatureC", "activity", "windSpeedKmh", "precipitationMm"].includes(key),
    )
  )
    throw new OutfitInputError("Unknown outfit question fields.");
  if (p.temperatureC !== undefined) return suggest(p);
  const { latitude, longitude, timezone } = p;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    typeof timezone !== "string" ||
    timezone.length > 64
  )
    throw new OutfitInputError("Choose a valid place and time zone.");
  let date: string;
  try {
    date = dateInZone(now, timezone);
  } catch {
    throw new OutfitInputError("Choose a valid time zone.");
  }
  const day = await load({ latitude, longitude, timezone, date, metric: "temperature_2m" }).catch(() => null);
  const forecast = day ? closestForecast(day, now) : undefined;
  if (!forecast || forecast.value === null)
    throw new OutfitWeatherUnavailable("Today’s hourly forecast is unavailable. Enter the outdoor temperature to check your log.");
  const result = await suggest({ ...p, temperatureC: forecast.value });
  return { ...result, weatherBasis: { source: forecast.source, label: forecast.label, validAt: forecast.validAt, kind: "forecast" } };
}
