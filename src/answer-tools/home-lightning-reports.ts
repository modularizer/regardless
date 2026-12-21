/** An incomplete reporting archive, not a lightning detection network. */
import { dateInZone, shiftDay, record } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";

type Place = { latitude: number; longitude: number; timezone: string };
const radiusKm = 24;
const rad = Math.PI / 180;
export function lightningReportDays(input: unknown, place: Place, from: string, until: string): string[] {
  if (!input || typeof input !== "object" || !("features" in input) || !Array.isArray(input.features)) return [];
  const dates = new Set<string>();
  for (const feature of input.features) {
    const p = record(record(feature).properties);
    const geometry = record(record(feature).geometry);
    if ((typeof p.typetext === "string" ? p.typetext : "").trim().toUpperCase() !== "LIGHTNING" || geometry?.type !== "Point" || !Array.isArray(geometry.coordinates)) continue;
    const [lon, lat] = geometry.coordinates;
    if (typeof lon !== "number" || typeof lat !== "number" || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const hav = Math.sin((lat - place.latitude) * rad / 2) ** 2 + Math.cos(place.latitude * rad) * Math.cos(lat * rad) * Math.sin((lon - place.longitude) * rad / 2) ** 2;
    if (12742 * Math.asin(Math.min(1, Math.sqrt(hav))) > radiusKm) continue;
    if (typeof p.valid !== "string" || !Number.isFinite(Date.parse(p.valid))) continue;
    const date = dateInZone(new Date(p.valid), place.timezone);
    if (date >= from && date <= until) dates.add(date);
  }
  return [...dates].sort();
}

export async function homeLightningReports(place: Place, from: string, until: string, read = getSource) {
  const start = from < "2003-01-01" ? "2003-01-01" : from;
  const dl = 0.23 / Math.cos(place.latitude * rad);
  const source = "NWS Local Storm Reports via Iowa Environmental Mesonet";
  if (until < start || Math.abs(place.latitude) > 80 || Math.abs(place.longitude) + dl > 180)
    return { days: [] as never[], snowRecords: undefined, dates: [], source, radiusKm, coverageLimited: true };
  const dates = new Set<string>();
  // Match the snowfall storm-report request exactly so both searches share
  // the same dated receipt in Postgres.
  for (let year = Number(start.slice(0, 4)); year <= Number(until.slice(0, 4)); year++) {
    const response = await read(sourceURL("https://mesonet.agron.iastate.edu/geojson/lsr.geojson", {
      west: (place.longitude - dl).toFixed(3), east: (place.longitude + dl).toFixed(3),
      north: (place.latitude + 0.23).toFixed(3), south: (place.latitude - 0.23).toFixed(3),
      sts: shiftDay(year + "-01-01", -1) + "T00:00Z", ets: shiftDay(year + "-12-31", 2) + "T00:00Z",
    }), 12 * 60 * 60_000, { timeout: 12_000, maxBytes: 1_600_000, accept: "application/json",
      settledArchive: shiftDay(year + "-12-31", 2) < new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10) });
    const raw = record(JSON.parse(response.body));
    if (raw?.type !== "FeatureCollection" || !Array.isArray(raw.features) || raw.features.length >= 10_000)
      throw new Error("Lightning archive response unavailable or incomplete");
    for (const date of lightningReportDays(raw, place, start, until)) dates.add(date);
  }
  return { days: [] as never[], snowRecords: undefined, dates: [...dates].sort(), source, radiusKm, coverageLimited: true };
}
