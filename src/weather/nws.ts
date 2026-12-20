/** Official Weather.gov published hourly forecast, not a numerical model substitute. */
import { items, numberOrNull, record, sameDay } from "./model.js";
import type { Metric, Point, Series } from "./model.js";
import { getSource } from "./upstream.js";

export const nwsSource = "weather-gov";
const instant = (value: unknown) =>
  typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
const compass = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export function parseNws(body: string, metric: Metric) {
  const properties = record(record(JSON.parse(body)).properties);
  const points = items(properties.periods).flatMap((entry): Point[] => {
    const p = record(entry),
      time = instant(p.startTime);
    if (!time) return [];
    const t = numberOrNull(p.temperature);
    const temperature = t === null ? null : p.temperatureUnit === "F" ? ((t - 32) * 5) / 9 : p.temperatureUnit === "C" ? t : null;
    // A range is not a single value; do not fabricate a midpoint.
    const mph = typeof p.windSpeed === "string" ? /^(\d+) mph$/.exec(p.windSpeed)?.[1] : undefined;
    const wind = mph === undefined ? null : Number(mph) * 1.609344;
    const bearing = typeof p.windDirection === "string" ? compass.indexOf(p.windDirection) : -1;
    const probability = numberOrNull(record(p.probabilityOfPrecipitation).value);
    return [
      {
        time,
        value: metric === "temperature_2m" ? temperature : metric === "wind_speed_10m" ? wind : null,
        weather: {
          ...(typeof p.isDaytime === "boolean" ? { daylight: p.isDaytime ? "day" : "night" } : {}),
          ...(wind === null ? {} : { windKmh: wind }),
          ...(bearing < 0 ? {} : { windFromDegrees: bearing * 22.5 }),
          ...(probability !== null && probability >= 0 && probability <= 100 ? { precipitationProbability: probability } : {}),
        },
      },
    ];
  });
  return { points, issuedAt: instant(properties.updateTime), periods: properties.periods };
}

export async function nwsForecastUrl(location: { latitude: number; longitude: number }) {
  const point = new URL(`https://api.weather.gov/points/${location.latitude.toFixed(4)},${location.longitude.toFixed(4)}`);
  const metadata = await getSource(point, 24 * 60 * 60_000);
  const target = record(record(JSON.parse(metadata.body)).properties).forecastHourly;
  // Follow only the documented API route; never fetch arbitrary links from an upstream reply.
  if (typeof target !== "string" || !/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast\/hourly$/.test(target))
    throw new Error("Weather.gov did not identify a supported hourly forecast.");
  return new URL(target);
}

export async function readNws(location: { latitude: number; longitude: number }) {
  const result = await getSource(await nwsForecastUrl(location), 10 * 60_000);
  const parsed = parseNws(result.body, "temperature_2m");
  if (!parsed.points.some((p) => p.value !== null)) throw new Error("Weather.gov returned no valid hourly forecast.");
  return result;
}

export function nwsSeries(body: string, retrievedAt: string, q: { date: string; timezone: string; metric: Metric }, saved = false): Series {
  const { points, issuedAt } = parseNws(body, q.metric);
  return {
    id: nwsSource,
    label: "Weather.gov",
    kind: saved ? "local-capture" : "forecast",
    leadDays: null,
    issuedAt,
    retrievedAt,
    provider: "National Weather Service · Weather.gov hourly forecast",
    points: sameDay(points, q.date, q.timezone),
  };
}
