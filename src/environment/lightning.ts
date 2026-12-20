/** NOAA NWS impact reports, relayed by Iowa State's IEM. Not a network of detected ground strikes. */
import { dateInZone, items, numberOrNull, record, shiftDay, validDay } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";

const endpoint = "https://mesonet.agron.iastate.edu/geojson/lsr.geojson";
const source = "NOAA NWS local storm reports (via Iowa Environmental Mesonet)";
const radiusKm = 50;
const rad = Math.PI / 180;

interface Query {
  latitude: number;
  longitude: number;
  date: string;
  timezone: string;
}
export interface LightningCapture {
  id: "noaa-lightning-reports";
  body: string;
  retrievedAt: string;
  first: string;
  last: string;
}
export interface LightningPoint {
  time: string;
  latitude: number;
  longitude: number;
  details: string;
}
export interface LightningSeries {
  source: string;
  kind: "ground-strike" | "satellite-flash" | "impact-report";
  points: LightningPoint[];
}

function distance(lat: number, lon: number, q: Query) {
  const a =
    Math.sin(((lat - q.latitude) * rad) / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(q.latitude * rad) * Math.sin(((lon - q.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.max(0, Math.min(a, 1))));
}
function features(body: string): unknown[] {
  const data = record(JSON.parse(body));
  if (data.type !== "FeatureCollection" || !Array.isArray(data.features)) throw new Error("Unexpected IEM storm report response");
  // The upstream query silently caps results at this threshold; don't present partial results as complete.
  if (data.features.length >= 10_000) throw new Error("Incomplete IEM storm report response");
  return items(data.features);
}
export function lightningPoints(body: string, q: Query): LightningSeries {
  const points = new Map<string, LightningPoint>();
  for (const raw of features(body)) {
    const feature = record(raw),
      props = record(feature.properties),
      geom = record(feature.geometry);
    if (
      feature.type !== "Feature" ||
      geom.type !== "Point" ||
      !Array.isArray(geom.coordinates) ||
      typeof props.typetext !== "string" ||
      props.typetext.trim().toUpperCase() !== "LIGHTNING"
    )
      continue;
    const longitude = numberOrNull(geom.coordinates[0]),
      latitude = numberOrNull(geom.coordinates[1]);
    if (
      latitude === null ||
      longitude === null ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      distance(latitude, longitude, q) > radiusKm
    )
      continue;
    if (
      typeof props.valid !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(props.valid) ||
      !validDay(props.valid.slice(0, 10)) ||
      !Number.isFinite(Date.parse(props.valid))
    )
      continue;
    const time = new Date(props.valid).toISOString();
    if (dateInZone(time, q.timezone) !== q.date) continue;
    const city = typeof props.city === "string" ? props.city.trim().slice(0, 100) : "";
    const state = typeof props.state === "string" && /^[A-Z]{2}$/.test(props.state) ? props.state : "";
    const details = [city, state].filter(Boolean).join(", ") || "Lightning reported";
    const key = [time, latitude, longitude].join("|");
    if (!points.has(key)) points.set(key, { time, latitude, longitude, details });
  }
  return {
    source,
    kind: "impact-report",
    points: [...points.values()].sort((a, b) => a.time.localeCompare(b.time) || a.latitude - b.latitude || a.longitude - b.longitude),
  };
}

export async function captureLightning(q: Query, horizon = 0): Promise<LightningCapture | null> {
  // Bounded US lookup. A nonempty archive is evidence of reports only;
  // no reports does not imply no lightning occurred.
  if (
    !validDay(q.date) ||
    !Number.isFinite(q.latitude) ||
    !Number.isFinite(q.longitude) ||
    q.latitude < 15 ||
    q.latitude > 74 ||
    Math.abs(q.longitude) > 180
  )
    return null;
  const today = dateInZone(new Date(), q.timezone);
  if (q.date > today) return null;
  const first = q.date;
  const expanded = shiftDay(first, Number.isFinite(horizon) && horizon >= 1 ? 1 : 0);
  const last = expanded > today ? today : expanded;
  const dy = radiusKm / 110;
  const dx = radiusKm / (110 * Math.cos((q.latitude + dy) * rad));
  if (Math.abs(q.longitude) + dx >= 180) return null;
  const response = await getSource(
    sourceURL(endpoint, {
      west: (q.longitude - dx).toFixed(5),
      east: (q.longitude + dx).toFixed(5),
      south: (q.latitude - dy).toFixed(5),
      north: (q.latitude + dy).toFixed(5),
      sts: shiftDay(first, -1) + "T00:00Z",
      ets: shiftDay(last, 2) + "T00:00Z",
    }),
    first === today || last === today ? 600_000 : 3_600_000,
  );
  const days = first === last ? [first] : [first, last];
  if (!days.some((date) => lightningPoints(response.body, { ...q, date }).points.length)) return null;
  return { id: "noaa-lightning-reports", body: response.body, retrievedAt: response.retrievedAt, first, last };
}
