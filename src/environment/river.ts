/** USGS stream gage height, in feet relative to that station's datum. Not a flood warning. */
import { dateInZone, items, numberOrNull, record, shiftDay } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";
import type { EnvironmentQuery } from "./providers.js";

const radiusKm = 25;
const rad = Math.PI / 180;
const stage = "00065";
const modern = "https://api.waterdata.usgs.gov/ogcapi/v1/collections/continuous/items";
const stationCatalog = "https://api.waterdata.usgs.gov/ogcapi/v1/collections/combined-metadata/items";
const modernCapture = "usgs-stage-v1";
const emptySeries = (): RiverSeries => ({ station: "", points: [] });
// Legacy WaterServices is scheduled for retirement February 22, 2027.
const iv = "https://waterservices.usgs.gov/nwis/iv/";
export interface RiverCapture {
  id: "usgs-river-stage";
  body: string;
  retrievedAt: string;
  first: string;
  last: string;
}
export interface RiverPoint {
  time: string;
  stageFt: number;
}
export interface RiverSeries {
  station: string;
  points: RiverPoint[];
}

function stationDistance(lat: number, lon: number, q: EnvironmentQuery) {
  const a =
    Math.sin(((lat - q.latitude) * rad) / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(q.latitude * rad) * Math.sin(((lon - q.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.max(0, Math.min(a, 1))));
}
function timeSeries(feed: Record<string, unknown>) {
  const series = record(feed.value).timeSeries;
  if (!Array.isArray(series)) throw new Error("Unexpected USGS stream gauge response");
  return items(series);
}
function stageNumber(value: unknown) {
  return numberOrNull(typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : value);
}
function observationTime(raw: unknown, q: EnvironmentQuery): string | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(raw) || !Number.isFinite(Date.parse(raw))) return null;
  const time = new Date(raw).toISOString();
  return dateInZone(time, q.timezone) === q.date ? time : null;
}
function modernStations(body: string, q: EnvironmentQuery) {
  const feed = record(JSON.parse(body));
  if (feed.type !== "FeatureCollection" || !Array.isArray(feed.features)) throw new Error("Unexpected USGS station catalog");
  const stations = new Map<string, { id: string; name: string; km: number }>();
  for (const raw of items(feed.features)) {
    const f = record(raw),
      p = record(f.properties),
      g = record(f.geometry);
    const id = p.monitoring_location_id,
      name = p.monitoring_location_name;
    if (
      typeof id !== "string" ||
      !/^USGS-\d{8,15}$/.test(id) ||
      typeof name !== "string" ||
      !name.trim() ||
      p.site_type_code !== "ST" ||
      p.parameter_code !== stage ||
      g.type !== "Point"
    )
      continue;
    const [longitude, latitude] = items(g.coordinates);
    const lon = numberOrNull(longitude),
      lat = numberOrNull(latitude);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const km = stationDistance(lat, lon, q);
    if (km <= radiusKm && (!stations.has(id) || km < stations.get(id)!.km)) stations.set(id, { id, name: name.slice(0, 160), km });
  }
  return [...stations.values()].sort((a, b) => a.km - b.km || a.id.localeCompare(b.id));
}
function modernRiverPoints(feed: Record<string, unknown>, q: EnvironmentQuery): RiverSeries {
  if (typeof feed.metadata !== "string" || typeof feed.observations !== "string") return emptySeries();
  const station = modernStations(feed.metadata, q).find((s) => s.id === feed.stationId);
  if (!station) return emptySeries();
  const observations = record(JSON.parse(feed.observations));
  if (observations.type !== "FeatureCollection" || !Array.isArray(observations.features)) throw new Error("Unexpected USGS observations");
  const points = new Map<string, RiverPoint>();
  for (const f of items(observations.features)) {
    const p = record(record(f).properties);
    if (p.monitoring_location_id !== station.id || p.parameter_code !== stage || p.unit_of_measure !== "ft") continue;
    const stageFt = stageNumber(p.value),
      time = observationTime(p.time, q);
    if (time && stageFt !== null && stageFt !== -999999) points.set(time, { time, stageFt });
  }
  return { station: points.size ? station.name : "", points: [...points.values()].sort((a, b) => a.time.localeCompare(b.time)) };
}
export function riverPoints(body: string, q: EnvironmentQuery): RiverSeries {
  const feed = record(JSON.parse(body));
  if (feed.kind === modernCapture) return modernRiverPoints(feed, q);
  // Older modern captures did not include station metadata. Do not guess their location or label.
  if (feed.type === "FeatureCollection") return emptySeries();
  const stations = timeSeries(feed)
    .flatMap((raw) => {
      const series = record(raw),
        variable = record(series.variable),
        site = record(series.sourceInfo);
      if (
        !items(variable.variableCode).some((code) => record(code).value === stage) ||
        record(variable.unit).unitCode !== "ft" ||
        typeof site.siteName !== "string"
      )
        return [];
      const geo = record(record(site.geoLocation).geogLocation);
      const lat = numberOrNull(geo.latitude),
        lon = numberOrNull(geo.longitude);
      if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return [];
      const km = stationDistance(lat, lon, q);
      if (km > radiusKm) return [];
      const missing = numberOrNull(variable.noDataValue);
      const points = new Map<string, RiverPoint>();
      for (const batch of items(series.values))
        for (const raw of items(record(batch).value)) {
          const v = record(raw),
            stageFt = stageNumber(v.value),
            time = observationTime(v.dateTime, q);
          if (time && stageFt !== null && stageFt !== missing) points.set(time, { time, stageFt });
        }
      return [{ station: site.siteName.slice(0, 160), km, points: [...points.values()].sort((a, b) => a.time.localeCompare(b.time)) }];
    })
    .filter((s) => s.points.length)
    .sort((a, b) => a.km - b.km || a.station.localeCompare(b.station));
  const best = stations[0];
  return best ? { station: best.station, points: best.points } : { station: "", points: [] };
}

/** Coverage is limited to USGS stream gauges with measurements within 25 km; not a property-level water depth. */
export async function captureRiver(q: EnvironmentQuery, horizon = 0): Promise<RiverCapture | null> {
  const today = dateInZone(new Date(), q.timezone);
  if (q.date > today) return null;
  const first = q.date,
    expanded = shiftDay(q.date, Math.max(0, Math.min(1, horizon))),
    last = expanded > today ? today : expanded;
  // Pad UTC bounds for every local timezone, then select observations by local day.
  const start = shiftDay(first, -1) + "T10:00:00Z",
    end = shiftDay(last, 1) + "T12:00:00Z";
  const days = first === last ? [first] : [first, last];
  const hasReadings = (body: string) => days.some((date) => riverPoints(body, { ...q, date }).points.length);
  const capture = (response: { body: string; retrievedAt: string }): RiverCapture | null =>
    hasReadings(response.body) ? { id: "usgs-river-stage", body: response.body, retrievedAt: response.retrievedAt, first, last } : null;
  if (!Number.isFinite(q.latitude) || !Number.isFinite(q.longitude) || Math.abs(q.latitude) > 90 || Math.abs(q.longitude) > 180)
    return null;
  const dy = radiusKm / 110;
  const dx = Math.min(180, radiusKm / (110 * Math.cos(q.latitude * rad)));
  const south = Math.max(-90, q.latitude - dy),
    north = Math.min(90, q.latitude + dy),
    west = q.longitude - dx,
    east = q.longitude + dx;
  const bbox = (left: number, right: number) => [left, south, right, north].map((v) => v.toFixed(5)).join(",");
  const boxes =
    dx === 180
      ? [bbox(-180, 180)]
      : west < -180
        ? [bbox(west + 360, 180), bbox(-180, east)]
        : east > 180
          ? [bbox(west, 180), bbox(-180, east - 360)]
          : [bbox(west, east)];
  const catalogs = await Promise.all(
    boxes.map(async (bounds) => {
      try {
        // Each source body is also archived independently by getSource.
        const metadata = await getSource(
          sourceURL(stationCatalog, { f: "json", bbox: bounds, site_type_code: "ST", parameter_code: stage, limit: 100 }),
          86_400_000,
        );
        return modernStations(metadata.body, q).map((station) => ({ station, metadata: metadata.body }));
      } catch {
        return [];
      }
    }),
  );
  const tried = new Set<string>();
  for (const { station, metadata } of catalogs
    .flat()
    .sort((a, b) => a.station.km - b.station.km || a.station.id.localeCompare(b.station.id))) {
    if (tried.size >= 3) break;
    if (tried.has(station.id)) continue;
    tried.add(station.id);
    try {
      const observations = await getSource(
        sourceURL(modern, {
          f: "json",
          monitoring_location_id: station.id,
          parameter_code: stage,
          datetime: start + "/" + end,
          limit: 500,
        }),
        3_600_000,
      );
      const result = capture({
        body: JSON.stringify({ kind: modernCapture, stationId: station.id, metadata, observations: observations.body }),
        retrievedAt: observations.retrievedAt,
      });
      if (result) return result;
    } catch {
      // A station with missing or unavailable observations must not prevent other nearby results.
    }
  }
  // The retired-service fallback remains bounding-box based and only runs in its supported latitude range.
  if (q.latitude < 17 - dy || q.latitude > 72 + dy || boxes.length !== 1) return null;
  const response = await getSource(
    sourceURL(iv, { format: "json", bBox: boxes[0]!, siteType: "ST", parameterCd: stage, startDT: start, endDT: end }),
    3_600_000,
  );
  return capture(response);
}
