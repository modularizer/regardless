/** NOAA GHCN-D daily new-snow measurements. Date is the station's reporting day. */
import { getSource, sourceURL } from "../weather/upstream.js";
import { dateInZone, shiftDay, validDay, record, items } from "../weather/model.js";

interface Point { latitude: number; longitude: number }
const settledDate = (until: string) => until < new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
function finite(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}
const km = (a: Point, b: Point) => {
  const radians = Math.PI / 180;
  const dlat = (b.latitude - a.latitude) * radians, dlon = (b.longitude - a.longitude) * radians;
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(dlon / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
export function parseSnowMeasurements(data: unknown, place: Point, from: string, until: string) {
  if (!Array.isArray(data)) return [];
  const stations = new Map<string, { distance: number; rows: Map<string, SnowRow> }>();
  type SnowRow = { date: string; snowfallCm: number; source: string; kind: "station"; trace: boolean };
  for (const rawItem of data) {
    const item = record(rawItem);
    if (!item || typeof item !== "object" || typeof item.STATION !== "string" || !/^[A-Z0-9]{6,16}$/.test(item.STATION) ||
      typeof item.DATE !== "string" || !validDay(item.DATE) || item.DATE < from || item.DATE > until) continue;
    const snowfall = finite(item.SNOW), latitude = finite(item.LATITUDE), longitude = finite(item.LONGITUDE);
    if (snowfall === null || snowfall < 0 || snowfall > 5_000 || latitude === null || longitude === null ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const [measurement, quality] = typeof item.SNOW_ATTRIBUTES === "string" ? item.SNOW_ATTRIBUTES.split(",") : ["", ""];
    if (quality?.trim() || measurement === "P") continue;
    const distance = km(place, { latitude, longitude });
    if (distance > 24) continue;
    let station = stations.get(item.STATION);
    if (!station) {
      station = { distance, rows: new Map() };
      stations.set(item.STATION, station);
    }
    const name = typeof item.NAME === "string" ? item.NAME.replace(/[, ]+US$/, "").trim().slice(0, 64) : "";
    station.rows.set(item.DATE, {
      date: item.DATE, snowfallCm: snowfall / 10, trace: measurement === "T", kind: "station",
      source: "NOAA · " + (name || item.STATION) + " · " + Math.round(distance / 1.609344) + " mi away",
    });
  }
  // Don't stitch the highest totals from different stations into one local record.
  const closest = [...stations.values()].sort((a, b) => a.distance - b.distance)[0];
  return closest ? [...closest.rows.values()] : [];
}

export function closestSnowStations(data: unknown, place: Point, element = "SNOW", limit = 10): string[] {
  if (!data || typeof data !== "object" || !("results" in data) || !Array.isArray(data.results)) return [];
  const candidates = new Map<string, number>();
  for (const value of data.results) {
    const result = record(value);
    const point = record(items(result.boundingPoints)[0]).coordinates;
    if (!Array.isArray(point) || point.length !== 2) continue;
    const longitude = finite(point[0]), latitude = finite(point[1]);
    if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const distance = km(place, { latitude, longitude });
    if (distance > 24 || !Array.isArray(result.stations)) continue;
    for (const value of result.stations) {
      const station = record(value);
      const id = station.id;
      if (typeof id === "string" && /^[A-Z0-9]{6,16}$/.test(id) &&
        Array.isArray(station.dataTypes) && station.dataTypes.some(field => record(field).id === element))
        candidates.set(id, Math.min(distance, candidates.get(id) ?? Infinity));
    }
  }
  return [...candidates].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([id]) => id);
}

export async function homeSnowMeasurements(place: Point, from: string, until: string, read = getSource) {
  const { latitude, longitude } = place;
  if (Math.abs(latitude) > 85) return [];
  const dl = 0.23 / Math.cos(latitude * Math.PI / 180);
  const bbox = [latitude + 0.23, longitude - dl, latitude - 0.23, longitude + dl].map(n => n.toFixed(3)).join(",");
  if (Math.abs(longitude) + dl > 180) return [];
  // Geographic discovery and reading station data are separate NOAA endpoints.
  // Align discovery to the beginning of the month so adjacent searches reuse it.
  const monthEnd = new Date(Date.UTC(Number(until.slice(0, 4)), Number(until.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const catalog = await read(sourceURL("https://www.ncei.noaa.gov/access/services/search/v1/data", {
    dataset: "daily-summaries", dataTypes: "SNOW", bbox, limit: 80, offset: 0,
    startDate: from.slice(0, 7) + "-01T00:00:00", endDate: monthEnd + "T23:59:59",
  }), 12 * 60 * 60_000, { timeout: 5_500, maxBytes: 1_000_000, accept: "application/json", settledArchive: settledDate(monthEnd) });
  const stations = closestSnowStations(JSON.parse(catalog.body), place);
  if (!stations.length) return [];
  const url = sourceURL("https://www.ncei.noaa.gov/access/services/data/v1", {
    dataset: "daily-summaries", dataTypes: "SNOW", startDate: from, endDate: until, stations: stations.join(","),
    includeStationName: "true", includeStationLocation: "true", includeAttributes: "true", units: "metric", format: "json",
  });
  const response = await read(url, 3 * 60 * 60_000, { timeout: 5_500, maxBytes: 250_000, accept: "application/json", settledArchive: settledDate(until) });
  return parseSnowMeasurements(JSON.parse(response.body), place, from, until);
}

type DailyMetric = "rain" | "precip" | "snow";
type DailyRow = {
  date: string; kind: "station"; source: string; distanceKm: number;
  rainMm: number | null; precipitationMm: number | null; snowfallCm: number | null;
  reportKind?: "storm";
};
function dailyAmount(item: Record<string, unknown>, key: "PRCP" | "SNOW" | "TMAX" | "TMIN" | "WSF2" | "WSF5") {
  const value = finite(item[key]);
  const [measurement, quality] = typeof item[key + "_ATTRIBUTES"] === "string"
    ? (item[key + "_ATTRIBUTES"] as string).split(",") : ["", ""];
  const temperature = key === "TMAX" || key === "TMIN";
  return value === null || (temperature ? value < -90 || value > 65 : value < 0 || value > 5_000) || quality?.trim() || ["A", "P", "T"].includes(measurement?.trim() ?? "")
    ? null : value;
}

export function parseDailyPrecipitation(data: unknown, place: Point, from: string, until: string, metrics: DailyMetric[], allReports = false, partialMetrics = false) {
  if (!Array.isArray(data)) return [];
  const days = new Map<string, { distance: number; station: string; row: DailyRow }>();
  for (const rawItem of data) {
    const item = record(rawItem);
    if (!item || typeof item.STATION !== "string" || !/^[A-Z0-9]{6,16}$/.test(item.STATION) ||
      typeof item.DATE !== "string" || !validDay(item.DATE) || item.DATE < from || item.DATE > until) continue;
    const latitude = finite(item.LATITUDE), longitude = finite(item.LONGITUDE);
    if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const distance = km(place, { latitude, longitude });
    if (distance > 24) continue;
    const precipitationMm = dailyAmount(item, "PRCP");
    const snowMm = dailyAmount(item, "SNOW");
    // A gauge's total includes melted snow. Don't label it rain unless the
    // same station reported zero snowfall. A missing snowfall is not zero.
    const rainMm = snowMm === 0 ? precipitationMm : null;
    const snowfallCm = snowMm === null ? null : snowMm / 10;
    const values = { rain: rainMm, precip: precipitationMm, snow: snowfallCm };
    if (partialMetrics ? metrics.every(metric => values[metric] === null) : metrics.some(metric => values[metric] === null)) continue;
    const name = typeof item.NAME === "string" ? item.NAME.replace(/[, ]+US$/, "").trim().slice(0, 64) : "";
    const source = "NOAA · " + (name || item.STATION) + " · " + Math.round(distance / 1.609344) + " mi away";
    const key = allReports ? item.DATE + "/" + item.STATION : item.DATE;
    const earlier = days.get(key);
    // Pick the closest reporting station independently for each day, before
    // comparing the amount. The date range or threshold must not pick the station.
    if (!earlier || distance < earlier.distance || distance === earlier.distance && item.STATION < earlier.station)
      days.set(key, { distance, station: item.STATION,
        row: { date: item.DATE, kind: "station", source, distanceKm: distance, rainMm, precipitationMm, snowfallCm } });
  }
  return [...days.values()].map(({ row }) => row).sort((a, b) => a.date.localeCompare(b.date));
}

export async function homeDailyPrecipitation(place: Point, from: string, until: string, metrics: DailyMetric[], read = getSource, allReports = false, onUnavailable = () => {}, partialMetrics = false) {
  const { latitude, longitude } = place;
  if (Math.abs(latitude) > 85) return [];
  const dl = 0.23 / Math.cos(latitude * Math.PI / 180);
  if (Math.abs(longitude) + dl > 180) return [];
  const bbox = [latitude + 0.23, longitude - dl, latitude - 0.23, longitude + dl].map(n => n.toFixed(3)).join(",");
  const element = metrics.includes("rain") || metrics.includes("snow") ? "SNOW" : "PRCP";
  const dataTypes = metrics.every(metric => metric === "snow") ? "SNOW" : element === "SNOW" ? "PRCP,SNOW" : "PRCP";
  const matches: DailyRow[] = [];
  // Both a one-day lookup and a rolling search read the same candidate stations
  // and the same cached payload for the calendar year before filtering dates.
  for (let year = Number(from.slice(0, 4)); year <= Number(until.slice(0, 4)); year++) {
    const startDate = year + "-01-01", endDate = year + "-12-31";
    const catalog = await read(sourceURL("https://www.ncei.noaa.gov/access/services/search/v1/data", {
      dataset: "daily-summaries", dataTypes: element, bbox, limit: 80, offset: 0,
      startDate: startDate + "T00:00:00", endDate: endDate + "T23:59:59",
    }), 12 * 60 * 60_000, { timeout: 8_000, maxBytes: 1_000_000, accept: "application/json", settledArchive: settledDate(endDate) });
    const catalogData = record(JSON.parse(catalog.body));
    if (!Array.isArray(catalogData?.results)) throw new Error("Daily station catalog unavailable");
    const stations = closestSnowStations(catalogData, place, element, allReports ? 80 : 6);
    const batches = Array.from({ length: Math.ceil(stations.length / 12) }, (_, index) => stations.slice(index * 12, index * 12 + 12));
    let successes = 0, lastError: unknown;
    for (let index = 0; index < batches.length; index += 3) {
      const settled = await Promise.allSettled(batches.slice(index, index + 3).map(async batch => {
        const response = await read(sourceURL("https://www.ncei.noaa.gov/access/services/data/v1", {
          dataset: "daily-summaries", dataTypes, startDate, endDate, stations: batch.join(","),
          includeStationName: "true", includeStationLocation: "true", includeAttributes: "true", units: "metric", format: "json",
        }), 12 * 60 * 60_000, { timeout: 15_000, maxBytes: 1_600_000, accept: "application/json", settledArchive: settledDate(endDate) });
        const data = JSON.parse(response.body);
        if (!Array.isArray(data)) throw new Error("Daily precipitation archive unavailable");
        return parseDailyPrecipitation(data, place, from > startDate ? from : startDate,
          until < endDate ? until : endDate, metrics, allReports, partialMetrics);
      }));
      for (const result of settled) {
        if (result.status === "fulfilled") { successes++; matches.push(...result.value); }
        else { lastError = result.reason; onUnavailable(); }
      }
    }
    if (batches.length && !successes) throw lastError;
  }
  return matches;
}

type SnowReportPlace = Point & { timezone: string };
const stormArchiveStart = "2003-01-01";
export function parseSnowStormReports(data: unknown, place: SnowReportPlace, from: string, until: string): DailyRow[] {
  if (!data || typeof data !== "object" || !("features" in data) || !Array.isArray(data.features)) return [];
  const rows = new Map<string, DailyRow>();
  for (const feature of data.features) {
    const item = record(record(feature).properties);
    const geometry = record(record(feature).geometry);
    const coordinates = geometry.coordinates;
    if (!Array.isArray(coordinates) || geometry.type !== "Point") continue;
    if (typeof item.typetext !== "string" || item.qualifier !== "M" || !/^(?:HEAVY )?SNOW$/.test(item.typetext) || item.unit !== "INCH") continue;
    const amount = finite(item.magf), lon = finite(coordinates[0]), lat = finite(coordinates[1]);
    if (amount === null || amount <= 0 || amount > 196 || lon === null || lat === null || Math.abs(lon) > 180 || Math.abs(lat) > 90) continue;
    if (typeof item.valid !== "string" || !Number.isFinite(Date.parse(item.valid))) continue;
    const date = dateInZone(new Date(item.valid), place.timezone);
    if (date < from || date > until) continue;
    const distanceKm = km(place, { latitude: lat, longitude: lon });
    if (distanceKm > 24 || typeof item.remark !== "string") continue;
    // A storm total may span several days. Accept only the reported amount
    // explicitly tied to an overnight or <=24-hour snowfall measurement.
    const duration = /^\s*(\d+(?:\.\d+)?)\s*(?:INCH(?:ES)?|IN\.?)\b[^.\n]{0,38}?\b(?:OVERNIGHT\b|(?:IN|OVER|DURING)\s+(?:(?:THE\s+)?(?:PAST|LAST)\s+)?(\d+(?:\.\d+)?)\s*(?:-\s*)?HOURS?\b)/i.exec(item.remark);
    if (!duration || Math.abs(Number(duration[1]) - amount) > 1e-6 ||
      (duration[2] && (Number(duration[2]) <= 0 || Number(duration[2]) > 24))) continue;
    const city = typeof item.city === "string" ? item.city.trim().slice(0, 64) : "";
    const source = "NWS storm report" + (city ? " · " + city : "") + " · " + Math.round(distanceKm / 1.609344) + " mi away";
    rows.set([date, lat, lon, amount].join("/"), {
      date, snowfallCm: amount * 2.54, kind: "station", reportKind: "storm", source, distanceKm,
      precipitationMm: null, rainMm: null,
    });
  }
  return [...rows.values()];
}

async function homeSnowStormReports(place: SnowReportPlace, from: string, until: string, read: typeof getSource) {
  if (until < stormArchiveStart || Math.abs(place.latitude) > 85) return [];
  const dl = 0.23 / Math.cos(place.latitude * Math.PI / 180);
  if (Math.abs(place.longitude) + dl > 180) return [];
  const rows: DailyRow[] = [];
  for (let year = Math.max(2003, Number(from.slice(0, 4))); year <= Number(until.slice(0, 4)); year++) {
    const startDate = year + "-01-01", endDate = year + "-12-31";
    const readback = await read(sourceURL("https://mesonet.agron.iastate.edu/geojson/lsr.geojson", {
      west: (place.longitude - dl).toFixed(3), east: (place.longitude + dl).toFixed(3),
      north: (place.latitude + 0.23).toFixed(3), south: (place.latitude - 0.23).toFixed(3),
      sts: shiftDay(startDate, -1) + "T00:00Z", ets: shiftDay(endDate, 2) + "T00:00Z",
    }), 12 * 60 * 60_000, { timeout: 12_000, maxBytes: 1_600_000, accept: "application/json", settledArchive: settledDate(shiftDay(endDate, 2)) });
    const data = record(JSON.parse(readback.body));
    if (!Array.isArray(data?.features)) throw new Error("Snow storm report archive unavailable");
    rows.push(...parseSnowStormReports(data, place, from > startDate ? from : startDate,
      until < endDate ? until : endDate));
  }
  return rows;
}

export async function searchDailyPrecipitation(place: SnowReportPlace, from: string, until: string, metrics: DailyMetric[],
  includeStormReports: boolean, read = getSource, partialMetrics = false) {
  let sourceUnavailable = false;
  const [daily, storms] = await Promise.allSettled([
    homeDailyPrecipitation(place, from, until, metrics, read, true, () => { sourceUnavailable = true; }, partialMetrics),
    includeStormReports ? homeSnowStormReports(place, from, until, read) : Promise.resolve([]),
  ]);
  if (daily.status === "rejected" && (storms.status === "rejected" || !includeStormReports)) throw daily.reason;
  return { days: [
    ...(daily.status === "fulfilled" ? daily.value : []),
    ...(storms.status === "fulfilled" ? storms.value : []),
  ], sourceUnavailable: sourceUnavailable || daily.status === "rejected" || storms.status === "rejected" };
}

/** Daily station extremes, using one nearby reporting station for each date. */
export async function homeDailyTemperature(place: Point, from: string, until: string, metric: "high" | "low" | "wind" | "gust", read = getSource) {
  const { latitude, longitude } = place;
  const dl = 0.23 / Math.cos(latitude * Math.PI / 180);
  if (Math.abs(latitude) > 85 || Math.abs(longitude) + dl > 180) return [];
  const bbox = [latitude + 0.23, longitude - dl, latitude - 0.23, longitude + dl].map(n => n.toFixed(3)).join(",");
  const type = ({ high:"TMAX",low:"TMIN",wind:"WSF2",gust:"WSF5" } as const)[metric];
  const speed = metric === "wind" || metric === "gust";
  const results = new Map<string, { distance: number; station: string; row: { date: string; kind: "station"; source: string; distanceKm: number; high?: number | null; low?: number | null; windKmh?: number; gustKmh?: number } }>();
  for (let yr = Number(from.slice(0, 4)); yr <= Number(until.slice(0, 4)); yr++) {
    const startDate = yr + "-01-01", endDate = yr + "-12-31";
    const catalog = await read(sourceURL("https://www.ncei.noaa.gov/access/services/search/v1/data", {
      dataset: "daily-summaries", dataTypes: type, bbox, limit: 80, offset: 0,
      startDate: startDate + "T00:00:00", endDate: endDate + "T23:59:59",
    }), 12 * 60 * 60_000, { timeout: 8_000, maxBytes: 1_000_000, accept: "application/json", settledArchive: settledDate(endDate) });
    const catalogData = record(JSON.parse(catalog.body));
    if (!Array.isArray(catalogData?.results)) throw new Error("Daily station temperature catalog unavailable");
    const stations = closestSnowStations(catalogData, place, type, 8);
    if (!stations.length) continue;
    const response = await read(sourceURL("https://www.ncei.noaa.gov/access/services/data/v1", {
      dataset: "daily-summaries", dataTypes: type, startDate, endDate, stations: stations.join(","),
      includeStationName: "true", includeStationLocation: "true", includeAttributes: "true", units: speed ? "standard" : "metric", format: "json",
    }), 12 * 60 * 60_000, { timeout: 12_000, maxBytes: 1_000_000, accept: "application/json", settledArchive: settledDate(endDate) });
    const data = JSON.parse(response.body);
    if (!Array.isArray(data)) throw new Error("Daily station temperature archive unavailable");
    for (const rawItem of data) {
    const item = record(rawItem);
      if (typeof item.STATION !== "string" || !stations.includes(item.STATION) || typeof item.DATE !== "string" || !validDay(item.DATE) || item.DATE < from || item.DATE > until) continue;
      const lat = finite(item.LATITUDE), lon = finite(item.LONGITUDE), value = dailyAmount(item, type);
      if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || value === null || speed && value > 300) continue;
      const distance = km(place, { latitude: lat, longitude: lon });
      const previous = results.get(item.DATE);
      if (distance > 24 || previous && (distance > previous.distance || distance === previous.distance && item.STATION >= previous.station)) continue;
      const name = typeof item.NAME === "string" ? item.NAME.replace(/[, ]+US$/, "").trim().slice(0, 64) : "";
      const source = "NOAA · " + (name || item.STATION) + " · " + Math.round(distance / 1.609344) + " mi away";
      results.set(item.DATE, { distance, station: item.STATION, row: {
        date: item.DATE, kind: "station", source, distanceKm:distance,
        ...(speed ? { [metric === "wind" ? "windKmh" : "gustKmh"]:value * 1.609344 } : { high:metric === "high" ? value : null, low:metric === "low" ? value : null }),
      } });
    }
  }
  return [...results.values()].map(item => item.row);
}
