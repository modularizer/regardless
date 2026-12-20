/** Direct public sources run the same normalization as the hosted routes. No server fallback. */
import { alertView, environmentView, quakeView, stormView, surfaceView, type EnvironmentReplay } from "../environment/live-views.js";
import { validateEnvironment, type EnvironmentQuery } from "../environment/providers.js";
import { astronomyDayBounds, AstronomyInputError, calculateAstronomyDay,
  normalizeAstronomyQuery, validAstronomyDate, type AstronomyDay } from "../astronomy/day.js";
import { auroraCell, auroraForecast, type AuroraForecast, type AuroraPoint, getAuroraForecast } from "../aurora/provider.js";
import { getMarineForecast, getNoaaMarineSeries, noaaMarineProducts,
  parseMarineForecast, parseNoaaMarine, type MarineResult } from "../marine/providers.js";
import { contentSha256 } from "../storage/content-sha.js";
import { record, validDay } from "../weather/model.js";
import { readBrowserProviderReceipt } from "./provider-weather-runtime.js";
import { browserWatchHandler } from "./forecast-watches.js";
import { browserVerificationHandler } from "./forecast-verification.js";
import { browserCurrentForecastHistory } from "./current-forecast.js";
import { browserAuroraObservations, saveBrowserAuroraObservation } from "./aurora-observations.js";
import { lookupSaved, recentViews, saveView } from "./capture-index.js";

class BrowserWeatherInputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
function point(input: unknown): AuroraPoint {
  const row = record(input);
  const coordinate = (value: unknown) => typeof value === "number" ? value
    : typeof value === "string" && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim()) ? Number(value) : NaN;
  const latitude = coordinate(row.latitude), longitude = coordinate(row.longitude);
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180)
    throw new BrowserWeatherInputError("Choose valid coordinates.");
  return { latitude, longitude };
}
function locationDay(input: unknown): EnvironmentQuery {
  const row = record(input);
  if (typeof row.date !== "string" || typeof row.timezone !== "string")
    throw new BrowserWeatherInputError("Choose a date and time zone.");
  return { ...point(input), date: row.date, timezone: row.timezone };
}
function environmentRange(input: unknown) {
  const q = locationDay(input);
  try { new Intl.DateTimeFormat("en", { timeZone: q.timezone }); }
  catch { throw new BrowserWeatherInputError("Choose a valid time zone."); }
  if (!validDay(q.date)) throw new BrowserWeatherInputError("Choose a valid date.");
  return q;
}
const skyGroup = (day: Pick<AstronomyDay, "latitude" | "longitude" | "timezone">) =>
  JSON.stringify(["sky", day.latitude, day.longitude, day.timezone]);
function astronomyRange(input: unknown) {
  const q = record(input);
  const selected = normalizeAstronomyQuery(locationDay({ ...q, date: q.startDate }));
  const end = q.endDate;
  if (typeof end !== "string" || !validAstronomyDate(end) || end < selected.date || Date.parse(end) - Date.parse(selected.date) > 365 * 86_400_000)
    throw new AstronomyInputError("Choose up to 366 days in the saved astronomy date range.");
  return { selected, end };
}

type AuroraSaved = { forecast: AuroraForecast; grid: Uint8Array };
async function savedAurora(input: unknown) {
  const { latitude, longitude, date, timezone } = locationDay(input);
  const { from, to } = astronomyDayBounds(date, timezone), { index, cell } = auroraCell({ latitude, longitude });
  const result = await recentViews<AuroraSaved>("aurora", new Date(from).toISOString(), new Date(to).toISOString(), 100);
  const forecasts = result.rows.flatMap(({ id, item }) => {
    const value = item.grid[index];
    if (value === undefined || Date.parse(item.forecast.validAt) >= to) return [];
    const { observedInputAt, validAt, retrievedAt } = item.forecast;
    return [{ id, forecast: auroraForecast(cell, value, observedInputAt, validAt, retrievedAt) }];
  });
  return { forecasts, truncated: result.truncated };
}

function marineRequest(input: unknown) {
  const q = record(input);
  if (q.source === "open-meteo-marine") {
    const selected = point(q);
    const { latitude, longitude } = selected;
    return { source: q.source, latitude: Number(latitude.toFixed(4)), longitude: Number(longitude.toFixed(4)), days: 7 } as const;
  }
  if (q.source === "noaa-coops" && typeof q.station === "string" && /^\d{7}$/.test(q.station)) {
    const product = noaaMarineProducts.find(value => value === q.product);
    if (product) return { source: q.source, station: q.station, product, date: typeof q.date === "string" && validDay(q.date) ? q.date : null } as const;
  }
  throw new BrowserWeatherInputError("Enter ocean coordinates or a seven-digit NOAA station ID and product.");
}
type MarineQuery = ReturnType<typeof marineRequest>;
type StoredMarine = { query: MarineQuery; capture: Omit<MarineResult["capture"], "body"> & { receiptId: string }; provenance: Pick<MarineResult["series"], "location" | "requestedLocation" | "station" | "datum">; summary: { source: MarineResult["series"]["source"]; product: MarineResult["series"]["product"]; kind: MarineResult["series"]["kind"]; retrievedAt: string; firstValidAt: string; lastValidAt: string } };
function marineGroup(q: MarineQuery) {
  return q.source === "open-meteo-marine"
    ? JSON.stringify(["marine", q.source, q.latitude, q.longitude]) : JSON.stringify(["marine", q.source, q.station, q.product]);
}
async function archiveMarine(input: unknown) {
  const query = marineRequest(input);
  const { series, capture } = query.source === "open-meteo-marine" ? await getMarineForecast(query)
    : query.date ? await getNoaaMarineSeries({ ...query, date: query.date })
    : await Promise.reject(new BrowserWeatherInputError("Choose a UTC date for NOAA readings."));
  const firstValidAt = series.readings[0]?.validAt, lastValidAt = series.readings.at(-1)?.validAt;
  if (!firstValidAt || !lastValidAt) throw new Error("Marine capture returned no readings.");
  const { location, requestedLocation, station, datum, source, product, kind, retrievedAt } = series;
  const summary = { source, product, kind, retrievedAt, firstValidAt, lastValidAt };
  const { receiptId, sha256, normalizationVersion, stale } = capture;
  if (!receiptId) throw new Error("The marine provider receipt is missing.");
  const stored = await saveView<StoredMarine>(marineGroup(query), JSON.stringify([query, retrievedAt, sha256]),
    retrievedAt, { query, capture: { receiptId, retrievedAt, sha256, normalizationVersion, ...(stale ? { stale } : {}) }, summary,
      provenance: { location, ...(requestedLocation ? { requestedLocation } : {}), ...(station ? { station } : {}), ...(datum ? { datum } : {}) } });
  return { id: stored.id, series, sourceSha256: capture.sha256 };
}
async function replayMarine(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new BrowserWeatherInputError("Invalid marine capture ID.");
  const saved = await lookupSaved<StoredMarine>(id);
  if (!saved?.group.startsWith('["marine",')) throw new BrowserWeatherInputError("Saved marine reading not found.", 404);
  const { capture, query, provenance: { station, location } } = saved.item;
  const receipt = await readBrowserProviderReceipt(capture.receiptId);
  const body = receipt && new TextDecoder().decode(receipt.body);
  if (!body || capture.normalizationVersion !== 1 || await contentSha256(body) !== capture.sha256)
    throw new Error("Saved marine data failed its integrity check.");
  const replay = { body, retrievedAt: capture.retrievedAt, ...(capture.stale ? { stale: true } : {}) };
  const normalized = query.source === "open-meteo-marine" ? await parseMarineForecast(replay, { latitude: query.latitude, longitude: query.longitude })
    : await parseNoaaMarine(replay, { ...query, date: query.date ?? "" }, { id: station?.id, name: station?.name, lat: location.latitude, lon: location.longitude });
  return { id, series: normalized.series, sourceSha256: capture.sha256 };
}

type Action = (input: unknown) => unknown;
function viewRead<T extends { recorded: boolean }>(
  kind: string, view: (q: EnvironmentQuery, replay?: EnvironmentReplay) => Promise<T>, captured: (result: T) => boolean,
) {
  const group = (input: unknown) => {
    const q = validateEnvironment(environmentRange(input));
    return { q, index: JSON.stringify(["environment", kind, q.latitude, q.longitude, q.date, q.timezone]) };
  };
  return {
    async current(input: unknown) {
      const { q, index } = group(input), result = await view(q);
      if (captured(result)) {
        const identity = await contentSha256(JSON.stringify(result));
        await saveView(index, identity, new Date().toISOString(), result);
      }
      return result;
    },
    async recorded(input: unknown) {
      const { q, index } = group(input);
      const saved = await recentViews<T>(index, "", "\uffff", 1);
      const record = saved.rows[0]?.item;
      return record ? { ...record, recorded: true } : view(q, async () => null);
    },
  };
}
const air = viewRead("air", environmentView, value => !!(value.air || value.fires));
const surface = viewRead("surface", surfaceView, value => !!(value.snow || value.river || value.fog));
const storms = viewRead("storms", stormView, value => !!(value.hail || value.tornado || value.lightning));
const alerts = viewRead("warnings", alertView, value => !!value.capturedAt);
const quakes = viewRead("quakes", quakeView, value => value.source !== null);

const reads: Record<string, Action> = {
  getEnvironmentDay: air.current, getRecordedEnvironment: air.recorded,
  getSurfaceDay: surface.current, getRecordedSurface: surface.recorded,
  getStormDay: storms.current, getRecordedStormDay: storms.recorded,
  getAlertDay: alerts.current, getRecordedAlerts: alerts.recorded,
  getQuakeDay: quakes.current, getRecordedQuakeDay: quakes.recorded,
  auroraOutlook: async input => (await getAuroraForecast(point(input))).forecast,
  savedAuroraOutlooks: savedAurora,
  savedAstronomyDays: async input => {
    const { selected, end } = astronomyRange(input);
    const result = await recentViews<{ day: AstronomyDay; savedAt: string }>(skyGroup(selected), selected.date, end + "\uffff", 366);
    return { entries: result.rows.map(({ id, item }) => ({ id, ...item })), truncated: result.truncated };
  },
  marineCaptures: async input => {
    const result = await recentViews<StoredMarine>(marineGroup(marineRequest(input)), "", "\uffff", 100);
    return { captures: result.rows.map(({ id, item }) => ({ id, ...item.summary })), truncated: result.truncated };
  },
};
const writes: Record<string, Action> = {
  saveMarineCapture: archiveMarine,
  saveAstronomyDay: async input => {
    const day = calculateAstronomyDay(locationDay(input));
    const result = await saveView(skyGroup(day), JSON.stringify([day.date, day.algorithmVersion]), day.date,
      { day, savedAt: new Date().toISOString() });
    return { id: result.id, ...result.item };
  },
  saveAuroraOutlook: async input => {
    // The grid is global and contains no user's viewing coordinates.
    const p = point(input), { forecast, capture } = await getAuroraForecast({ latitude: 0, longitude: 0 });
    const result = await saveView<AuroraSaved>("aurora", JSON.stringify([capture.sha256, forecast.retrievedAt]), forecast.validAt,
      { forecast, grid: capture.grid });
    const { cell, index } = auroraCell(p);
    const { observedInputAt, validAt, retrievedAt } = forecast;
    return { id: result.id, forecast: auroraForecast(cell, capture.grid[index]!, observedInputAt, validAt, retrievedAt) };
  },
};

export function browserAdditionalHandler(route: string, method: string, profileId = "self-hosted"): Action | undefined {
  const watch = browserWatchHandler(route, method, profileId);
  if (watch) return watch;
  const confidence = browserVerificationHandler(route, method, profileId);
  if (confidence) return confidence;
  if (method === "GET" && route === "currentForecastHistory") return input => browserCurrentForecastHistory(input, profileId);
  if (method === "GET" && route === "auroraObservations") return input => browserAuroraObservations(input, profileId);
  if (method === "POST" && route === "saveAuroraObservation") return input => saveBrowserAuroraObservation(input, profileId);
  if (method === "GET" && route.startsWith("marineCapture/")) return () => replayMarine(route.slice("marineCapture/".length));
  const table = method === "GET" ? reads : method === "POST" ? writes : undefined;
  return table && Object.hasOwn(table, route) ? table[route] : undefined;
}
