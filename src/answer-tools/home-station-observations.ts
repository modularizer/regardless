/** Select observations by the requested coordinates and keep measured values separate from estimates. */
import { parseStationMetar, type FogPoint } from "../weather/station-metar.js";
import { nearbyWeatherSources } from "../weather/nearby-sources.js";
import { dateInZone, items, numberOrNull, record, shiftDay, type Point } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";

type Station = Awaited<ReturnType<typeof nearbyWeatherSources>>["stations"][number];
const dayMs = 86_400_000;
type Place = { latitude: number; longitude: number; timezone: string };
export function parseLocalStationObservations(body: string, stationId: string, first: number, last: number) {
  const out = { temperatures: [] as Point[], winds: [] as Point[], precipitation: [] as Point[], visibility: [] as FogPoint[] };
  const observations = items(record(JSON.parse(body)).features).slice(0, 500);
  const seen = new Set<string>();
  const quantity = (raw: unknown, factors: Record<string, number>, minimum: number, maximum: number) => {
    const reading = record(raw);
    if (typeof reading.unitCode !== "string" || (typeof reading.qualityControl === "string" && /^(?:X|Z|B)$/.test(reading.qualityControl)))
      return null;
    const factor = factors[reading.unitCode],
      value = numberOrNull(reading.value);
    const converted = factor === undefined || value === null ? null : value * factor;
    return converted !== null && converted >= minimum && converted <= maximum ? converted : null;
  };
  for (const row of observations) {
    const p = record(record(row).properties);
    if (typeof p.station === "string" && p.station !== "https://api.weather.gov/stations/" + stationId) continue;
    const stamp = typeof p.timestamp === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(p.timestamp) ? Date.parse(p.timestamp) : NaN;
    if (!Number.isFinite(stamp) || stamp < first || stamp > last) continue;
    const time = new Date(stamp).toISOString();
    if (seen.has(time)) continue;
    seen.add(time);
    const temperature = quantity(p.temperature, { "wmoUnit:degC": 1 }, -90, 65);
    const wind = quantity(p.windSpeed, { "wmoUnit:km_h-1": 1, "wmoUnit:m_s-1": 3.6 }, 0, 450);
    const rain = quantity(p.precipitationLastHour, { "wmoUnit:mm": 1, "wmoUnit:m": 1000 }, 0, 450);
    if (temperature !== null) out.temperatures.push({ time, value: temperature });
    if (wind !== null) out.winds.push({ time, value: wind });
    if (rain !== null) out.precipitation.push({ time, value: rain });
    const visibilityKm = quantity(p.visibility, { "wmoUnit:m": 0.001, "wmoUnit:km": 1 }, 0, 150);
    const metar = parseStationMetar(p.rawMessage, stationId, visibilityKm);
    if (visibilityKm !== null || metar.fog !== null || metar.condition) {
      const { condition, ...flags } = metar;
      out.visibility.push({ time, visibilityKm, ...flags, ...(condition ? { condition } : {}) });
    }
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.time.localeCompare(b.time));
  return out;
}

export async function homeStationObservations(
  place: Place,
  start: string,
  end: string,
  now: Date,
  { discover = nearbyWeatherSources, read = getSource, visibilityOnly = false } = {},
) {
  const firstDay = Date.parse(shiftDay(start, -1) + "T00:00:00Z");
  const lastDay = Date.parse(shiftDay(end, 2) + "T00:00:00Z");
  const first = Math.max(firstDay, +now - 7 * dayMs + 120_000);
  const last = Math.min(lastDay, +now);
  if (!Number.isFinite(first + last) || first >= last || end < dateInZone(new Date(first), place.timezone)) return null;
  // Discovery validates official redirects, sorts by distance, and discards remote or malformed stations.
  const catalog = await discover(place.latitude, place.longitude, (url, ttl) => read(url, ttl, { timeout: 4500 }));
  const stations = catalog.stations.filter((station) => station.distanceKm <= 35 && /^[A-Z0-9]{3,12}$/.test(station.id)).slice(0, 2);
  const range = {
    start: new Date(Math.ceil(first / 3_600_000) * 3_600_000).toISOString(),
    end: new Date(Math.ceil(last / 3_600_000) * 3_600_000).toISOString(),
    limit: 500,
  };
  for (const station of stations) {
    try {
      const url = sourceURL("https://api.weather.gov/stations/" + station.id + "/observations", range);
      const fetched = await read(url, 15 * 60_000, { timeout: 6500 });
      const observations = parseLocalStationObservations(fetched.body, station.id, first, last);
      const usable = (
        visibilityOnly
          ? observations.visibility.filter((point) => point.visibilityKm !== null || point.fog !== null)
          : [...observations.temperatures, ...observations.winds, ...observations.precipitation, ...observations.visibility]
      ).some((point) => {
        const date = dateInZone(point.time, place.timezone);
        return date >= start && date <= end;
      });
      if (usable) return { station, source: stationLabel(station), retrievedAt: fetched.retrievedAt, ...observations };
    } catch (error) {
      // Stop on an archive storage failure rather than serving unarchived provider data.
      if (error instanceof Error && "code" in error && typeof error.code === "string" && error.code.startsWith("weather_archive_"))
        throw error;
      if (stations.length === 1) throw error;
    }
  }
  return null;
}

function stationLabel(station: Station) {
  return (station.name === station.id ? station.id : station.name + " (" + station.id + ")") + " · " + station.distanceKm + " km away";
}
