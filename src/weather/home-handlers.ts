/** Shared home actions used by the HTTP adapter and by the browser runtime. */
import { homeForecastContext } from "../answer-tools/home-weather-context.js";
import { homeForecastHistory } from "../answer-tools/home-forecast-history.js";
import { homeForecast, homePastWeather, homeWeatherAnniversaries } from "../answer-tools/home-weather.js";
import { calculateAstronomyDay, AstronomyInputError } from "../astronomy/day.js";
import { exploreDay, extendedLead } from "./explore.js";
import { findAddress, findStation, resolvePoint } from "./location.js";
import { dateInZone, record } from "./model.js";
import { nearbyWeatherSources } from "./nearby-sources.js";
import { places } from "./providers.js";
import { pinTerrain } from "./pin-terrain.js";

export const homeForecastHandlers = {
  homeForecast,
  pinTerrain,
  homeForecastHistory,
  homeForecastContext,
  homePastWeather,
  homeWeatherAnniversaries,
};

function astronomyDay(input: unknown) {
  const { latitude, longitude, date, timezone } = record(input);
  const coordinate = (value: unknown) =>
    typeof value === "number" || (typeof value === "string" && /^[+-]?\d{1,3}(?:\.\d+)?$/.test(value.trim())) ? Number(value) : NaN;
  if (typeof date !== "string" || typeof timezone !== "string") throw new AstronomyInputError("Choose a date and place timezone.");
  return calculateAstronomyDay({ latitude: coordinate(latitude), longitude: coordinate(longitude), date, timezone });
}
export const weatherReadHandlers = {
  ...homeForecastHandlers,
  astronomyDay,
  async searchPlaces(query: Record<string, string>) {
    const name = query.name?.trim().normalize("NFC") ?? "";
    return name.length >= 2 && name.length <= 80 ? places(name) : [];
  },
  findAddress: (q: Record<string, string>) => findAddress(q.address ?? ""),
  findStation: (q: Record<string, string>) => findStation(q.code ?? ""),
  resolvePoint: (q: Record<string, string>) => resolvePoint(Number(q.latitude), Number(q.longitude)),
  nearbyWeatherSources: (q: Record<string, string>) => nearbyWeatherSources(Number(q.latitude), Number(q.longitude)),
  weatherDay: (q: Record<string, string>) => exploreDay({
    latitude: Number(q.latitude), longitude: Number(q.longitude), timezone: q.timezone ?? "",
    date: q.date ?? dateInZone(new Date(), q.timezone || "UTC"), metric: q.metric ?? "temperature",
    ...(q.run ? { run: q.run } : {}),
  }),
  getExtendedLead: (q: Record<string, string>) => extendedLead({
    latitude: Number(q.latitude), longitude: Number(q.longitude), timezone: q.timezone ?? "",
    metric: q.metric ?? "temperature", target: q.target ?? "",
  }),
};
