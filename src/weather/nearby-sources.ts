import { items, numberOrNull, record } from "./model.js";
import { getSource } from "./upstream.js";

type Read = (url: URL, ttl: number) => Promise<{ body: string }>;
const day = 86_400_000;
const radians = (v: number) => (v * Math.PI) / 180;
const valid = (v: number, max: number) => Number.isFinite(v) && Math.abs(v) <= max;
function distance(lat: number, lon: number, a: number, b: number) {
  const h = Math.sin(radians(a - lat) / 2) ** 2 + Math.cos(radians(lat)) * Math.cos(radians(a)) * Math.sin(radians(b - lon) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function nearbyStations(raw: unknown, latitude: number, longitude: number) {
  const seen = new Set<string>();
  return items(record(raw).features)
    .slice(0, 400)
    .flatMap((feature) => {
      const f = record(feature),
        p = record(f.properties),
        g = record(f.geometry);
      const [lon, lat] = items(g.coordinates);
      const a = numberOrNull(lat),
        b = numberOrNull(lon),
        id = p.stationIdentifier;
      if (
        g.type !== "Point" ||
        a === null ||
        b === null ||
        !valid(a, 90) ||
        !valid(b, 180) ||
        typeof id !== "string" ||
        !/^[A-Z0-9]{3,12}$/.test(id) ||
        seen.has(id)
      )
        return [];
      const km = distance(latitude, longitude, a, b);
      if (km > 75) return [];
      seen.add(id);
      const name = typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 100) : id;
      return [{ id, name, distanceKm: Math.round(km), latitude: a, longitude: b }];
    })
    .sort((a, b) => a.distanceKm - b.distanceKm || a.id.localeCompare(b.id))
    .slice(0, 6);
}

/** Read-only discovery via https://www.weather.gov/documentation/services-web-api. Never fetch a user URL. */
export async function nearbyWeatherSources(latitude: number, longitude: number, read: Read = getSource) {
  if (!valid(latitude, 90) || !valid(longitude, 180)) throw new Error("Invalid coordinates");
  const base = { forecast: ["Open-Meteo models"], locality: null as string | null, stations: [] as ReturnType<typeof nearbyStations> };
  try {
    const point = new URL(`https://api.weather.gov/points/${latitude.toFixed(2)},${longitude.toFixed(2)}`);
    const metadata = record(record(JSON.parse((await read(point, day)).body)).properties);
    if (
      typeof metadata.forecastHourly === "string" &&
      /^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast\/hourly$/.test(metadata.forecastHourly)
    )
      base.forecast.push("Weather.gov");
    const area = record(record(metadata.relativeLocation).properties);
    if (typeof area.city === "string" && area.city.trim())
      base.locality =
        area.city.trim().slice(0, 80) + (typeof area.state === "string" && /^[A-Z]{2}$/.test(area.state) ? ", " + area.state : "");
    const url = metadata.observationStations;
    if (typeof url !== "string" || !/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/stations$/.test(url))
      return { ...base, stationStatus: "unavailable" };
    base.stations = nearbyStations(JSON.parse((await read(new URL(url), day)).body), latitude, longitude);
    return { ...base, stationStatus: base.stations.length ? "found" : "none" };
  } catch {
    return { ...base, stationStatus: "unavailable" };
  }
}
