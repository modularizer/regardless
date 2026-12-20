/** Bounded provider plans. No user input can choose an upstream origin or product. */
import { astronomyDayBounds } from "../astronomy/day.js";
import { record } from "../weather/model.js";
import { validateRasterQuery, type Bounds, type RasterMetadata, type RasterQuery } from "./raster-domain.js";

export type RasterFeed = "radar" | "satellite" | "cloud-forecast";
export const radarFeed = "https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q-t.cgi";
export const satelliteFeed = "https://satellitemaps.nesdis.noaa.gov/arcgis/rest/services/Other/MERGEDGC_hourly/ImageServer";
const geomet = "https://geo.weather.gc.ca/geomet";
export const cloudLayer = "GDPS_15km_TotalCloudCover";
const minute = 60_000;
const width = 640, height = 420;
const coverage: Record<RasterFeed, Bounds> = { radar: [-126, 23, -66, 51], satellite: [-180, -76, 180, 76], "cloud-forecast": [-180, -90, 180, 90] };
const products: Record<RasterFeed, { productId: string; label: string; credit: string }> = {
  radar: { productId: "iem-nexrad-mosaic", label: "NEXRAD radar mosaic", credit: "NOAA NEXRAD • Iowa Environmental Mesonet" },
  "cloud-forecast": { productId: "msc-gdps-cloud-cover", label: "GDPS cloud forecast", credit: "Environment and Climate Change Canada • MSC GeoMet" },
  satellite: { productId: "noaa-goes-geocolor", label: "GOES GeoColor", credit: "NOAA NESDIS • CIRA" },
};
export function rasterFeedPlan(value: unknown, now = Date.now()) {
  const raw = record(value);
  const { feed, latitude, longitude, date, timezone, hour } = raw;
  if ((feed !== "radar" && feed !== "satellite" && feed !== "cloud-forecast") || typeof latitude !== "number" || typeof longitude !== "number"
    || typeof date !== "string" || typeof timezone !== "string") throw new Error("Choose a valid imagery date and place.");
  const query: RasterQuery = { latitude, longitude, date, timezone };
  validateRasterQuery(query);
  const [west, south, east, north] = coverage[feed];
  if (longitude < west || longitude > east || latitude < south || latitude > north)
    throw new Error(feed === "radar" ? "This radar feed covers the contiguous United States." : "This location is outside the satellite map’s latitude range.");
  const snap = (number: number) => Math.round(number * 4) / 4;
  const x = snap(longitude), y = snap(latitude);
  const bbox: Bounds = [Math.max(west, x - 3), Math.max(south, y - 2), Math.min(east, x + 3), Math.min(north, y + 2)];
  const { from, to, wall } = astronomyDayBounds(date, timezone);
  if (from > now && feed !== "cloud-forecast") throw new Error("Measured imagery isn’t available for a future date.");
  // Choose nearest UTC hour to local noon on historical days, rather than the midpoint of a DST day.
  let noon = from;
  while (noon < to - 60 * minute && wall(noon).slice(11, 13) !== "12") noon += 60 * minute;
  const latest = feed === "cloud-forecast" ? to - 1 : Math.min(now, to - 1);
  const defaultTime = feed !== "cloud-forecast" && now < to ? Math.max(from, now - 20 * minute) : noon;
  const target = typeof hour === "number" && Number.isFinite(hour) && hour >= from && hour <= latest ? hour : defaultTime;
  return { feed, bbox, from, to, target, now } as const;
}
type Plan = ReturnType<typeof rasterFeedPlan>;

function url(base: string, parameters: Record<string, string>) {
  const request = new URL(base);
  request.search = new URLSearchParams(parameters).toString();
  return request;
}
const iso = (ms: number) => new Date(ms).toISOString();

export function radarRequest(plan: Plan) {
  const observed = Math.floor(plan.target / (5 * minute)) * 5 * minute;
  if (observed < plan.from) throw new Error("No five-minute radar frame is available yet for this date.");
  const time = iso(observed).replace(".000Z", "Z");
  return { observed, image: url(radarFeed, {
    SERVICE: "WMS", VERSION: "1.1.1", REQUEST: "GetMap", LAYERS: "nexrad-n0q-wmst", STYLES: "",
    SRS: "EPSG:4326", BBOX: plan.bbox.join(","), WIDTH: String(width), HEIGHT: String(height),
    FORMAT: "image/png", TRANSPARENT: "TRUE", TIME: time,
  }) };
}
export function satelliteIndex(plan: Plan) {
  return url(satelliteFeed + "/query", {
    where: "category=1", time: [plan.from, Math.min(plan.to - 1, plan.now)].join(","),
    outFields: "objectid,start_time,end_time", returnGeometry: "false", f: "json",
  });
}
export function satelliteRequest(plan: Plan, response: unknown) {
  const index = record(response);
  if (index.error || index.exceededTransferLimit || !Array.isArray(index.features) || index.features.length > 148)
    throw new Error("NOAA’s satellite catalog didn’t return a usable list of scans.");
  const candidates = index.features.flatMap(item => {
    const { objectid: id, start_time: start, end_time: end } = record(record(item).attributes);
    return typeof id === "number" && Number.isSafeInteger(id) && id > 0 &&
      typeof start === "number" && Number.isSafeInteger(start) && typeof end === "number" && Number.isSafeInteger(end) &&
      start >= plan.from && end < plan.to && end <= plan.now && end >= start && end - start <= 30 * minute
      ? [{ id, end }] : [];
  }).sort((a, b) => Math.abs(a.end - plan.target) - Math.abs(b.end - plan.target) || b.end - a.end || a.id - b.id);
  const found = candidates[0];
  if (!found) throw new Error("NOAA has no archived GOES image for this date.");
  return { observed: found.end, image: url(satelliteFeed + "/exportImage", {
    bbox: plan.bbox.join(","), bboxSR: "4326", imageSR: "4326", adjustAspectRatio: "false", size: width + "," + height,
    format: "png32", f: "image", mosaicRule: JSON.stringify({ mosaicMethod: "esriMosaicLockRaster", lockRasterIds: [found.id] }),
  }) };
}
export function rasterFeedMetadata(plan: Plan, observed: number): RasterMetadata {
  return { ...products[plan.feed], kind: "observation", validAt: iso(observed), issuedAt: null, bbox: plan.bbox };
}

const geometWms = { SERVICE: "WMS", VERSION: "1.3.0", LAYERS: cloudLayer };
export const cloudForecastIndex = () => url(geomet, { ...geometWms, REQUEST: "GetCapabilities" });

// WMS publishes comma-separated instants and ISO intervals. Expand only the
// hour-based durations published by this product; reject ambiguous catalogs.
function wmsTimes(value: string) {
  const times = new Set<number>();
  const instant = (text: string) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(text)) return NaN;
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) && iso(parsed).replace(".000Z", "Z") === text ? parsed : NaN;
  };
  for (const entry of value.trim().split(",")) {
    const parts = entry.trim().split("/");
    const start = instant(parts[0] ?? "");
    const end = parts.length === 1 ? start : instant(parts[1] ?? "");
    const step = parts.length === 1 ? 60 * minute : Number(/^PT([1-9]\d?)H$/.exec(parts[2] ?? "")?.[1]) * 60 * minute;
    if ((parts.length !== 1 && parts.length !== 3) || !Number.isFinite(start) || !Number.isFinite(end) ||
      !Number.isFinite(step) || end < start || (end - start) % step !== 0 || (end - start) / step > 500)
      throw new Error("GeoMet did not publish an exact time catalog.");
    for (let at = start; at <= end; at += step) times.add(at);
    if (times.size > 512) throw new Error("GeoMet returned too many time slots.");
  }
  return [...times];
}

export function cloudForecastRequest(plan: Plan, catalog: { times: string; runs: string }) {
  const runs = wmsTimes(catalog.runs).filter(run => run <= plan.now).sort((a, b) => b - a);
  const valid = wmsTimes(catalog.times)
    .filter(t => t >= plan.from && t < plan.to && runs.some(run => run <= t))
    .sort((a, b) => Math.abs(a - plan.target) - Math.abs(b - plan.target) || a - b)[0];
  const run = valid === undefined ? undefined : runs.find(r => r <= valid);
  if (valid === undefined || run === undefined) throw new Error("GeoMet has no cloud forecast in this date’s currently available runs.");
  const exact = (at: number) => iso(at).replace(".000Z", "Z");
  const [west, south, east, north] = plan.bbox;
  return {
    metadata: { ...products["cloud-forecast"], kind: "forecast", validAt: iso(valid), issuedAt: iso(run), bbox: plan.bbox } satisfies RasterMetadata,
    image: url(geomet, {
      ...geometWms, REQUEST: "GetMap", STYLES: "CLOUD", CRS: "EPSG:4326", BBOX: [south, west, north, east].join(","),
      WIDTH: String(width), HEIGHT: String(height), FORMAT: "image/png", TRANSPARENT: "TRUE",
      TIME: exact(valid), DIM_REFERENCE_TIME: exact(run),
    }),
  };
}
