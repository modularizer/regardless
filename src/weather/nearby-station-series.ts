/** Expose the same station observations in Explore, with their source and actual retrieval time. */
import { homeStationObservations } from "../answer-tools/home-station-observations.js";
import { sameDay, type Metric, type Series } from "./model.js";

type Query = { latitude: number; longitude: number; timezone: string; date: string; metric: Metric };
export async function nearbyStationSeries(q: Query, now = new Date(), read = homeStationObservations): Promise<Series | null> {
  const result = await read(q, q.date, q.date, now);
  if (!result) return null;
  const samples = q.metric === "temperature_2m" ? result.temperatures : q.metric === "wind_speed_10m" ? result.winds : result.precipitation;
  // Precipitation is station-reported liquid-equivalent precipitation, never snowfall total.
  const points = sameDay(samples, q.date, q.timezone);
  if (!points.length) return null;
  return {
    id: "weather-gov-station-" + result.station.id.toLowerCase(),
    label: result.source,
    provider: "National Weather Service · station observations",
    kind: "station",
    leadDays: null,
    issuedAt: null,
    retrievedAt: result.retrievedAt,
    points,
  };
}
