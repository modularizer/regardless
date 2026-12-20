/** Default hosted website collection. Reuses the raw provider archive and never invents hourly data. */
import type { Database } from "../storage/database.js";
import { parseForecastLocation, WeeklyForecastEvolutionError } from "../weather/location-query.js";
import { dateInZone, record, shiftDay, validDay } from "../weather/model.js";
import { getArchivedProviderResponse, getProviderCapturesByDate } from "../weather/provider-archive.js";
import { enrichPublisherPlace } from "../weather/public-pages/locality.js";
import { defaultPublishers } from "../weather/public-pages/registry.js";
import type { PublishedPage, Publisher, PublisherPlace } from "../weather/public-pages/types.js";
import { getSource, ProviderHttpError } from "../weather/upstream.js";
import { queuePublicPageRepair } from "./public-page-repair-queue.js";
import { publisherCondition } from "./home-weather-gov.js";

const ttl = 3 * 60 * 60_000;
const cool = 30 * 60_000;
const maxBytes = 4_194_304;
const jobs = new Map<string, Promise<Capture | null>>();
const failures = new Map<string, number>();
const blockedHosts = new Map<string, number>();
const publicPrefix = "site-public-";
type Capture = { body: string; retrievedAt: string; stale?: boolean };
export type PublisherStatus = { id: string; label: string; state: "ready" | "unavailable" | "unsupported"; recoveryQueued?: boolean };
export const publicPagesEnabled = () => process.env.REGARDLESS_PUBLIC_FORECAST_PAGES !== "0";
const number = (value: unknown, low: number, high: number) =>
  typeof value === "number" && Number.isFinite(value) && value >= low && value <= high ? value : null;

function context(input: unknown, now: Date): PublisherPlace {
  const point = parseForecastLocation(input, now);
  const query = record(input);
  const short = (value: unknown) =>
    typeof value === "string" && /^[\p{L}\p{M}\p{N} .,'’()&-]{1,120}$/u.test(value.trim()) ? value.trim() : undefined;
  const name = short(query.name),
    region = short(query.region);
  return { ...point, ...(name && { name }), ...(region && { region }) };
}

async function address(publisher: Publisher, place: PublisherPlace) {
  try {
    const url = await publisher.page(place);
    return url && url.origin === "https://" + publisher.host && !url.username && !url.password && !url.hash ? url : null;
  } catch {
    return null;
  }
}

function availableDate(stamp: string, zone: string) {
  const date = new Date(stamp);
  return Number.isFinite(+date) ? dateInZone(date, zone) : null;
}

function unpack(publisher: Publisher, response: Capture, place: PublisherPlace): PublishedPage | null {
  if (response.body.length > maxBytes || !/^\s*(?:<!doctype\s+html|<html|<head|<body)/i.test(response.body)) return null;
  const received = availableDate(response.retrievedAt, place.timezone);
  if (!received) return null;
  try {
    const decoded = publisher.parse(response.body, place, new Date(response.retrievedAt));
    if (!decoded) return null;
    const rows = decoded.rows
      .slice(0, 16)
      .filter((row) => validDay(row.date) && row.date >= received && row.date <= shiftDay(received, 15));
    if (!rows.length || new Set(rows.map((row) => row.date)).size !== rows.length) return null;
    const cleaned = rows.flatMap((row) => {
      const high = number(row.high, -90, 65),
        low = number(row.low, -90, 65);
      if ((high === null && low === null && !row.condition) || (high !== null && low !== null && high < low)) return [];
      return [
        {
          date: row.date,
          high,
          low,
          windKmh: number(row.windKmh, 0, 450),
          precipitationProbability: number(row.precipitationProbability, 0, 100),
          condition: publisherCondition(row.condition?.slice(0, 120)),
        },
      ];
    });
    return cleaned.length ? { rows: cleaned } : null;
  } catch {
    return null;
  }
}

async function capture(db: Database, url: URL, now: Date, read = getSource): Promise<Capture | null> {
  const existing = jobs.get(url.href);
  if (existing) return existing;
  const inCooldown = (blockedHosts.get(url.hostname) ?? 0) > +now || (failures.get(url.href) ?? 0) > +now;
  if (inCooldown || jobs.size >= 6) {
    // Congestion or a publisher refusal does not erase the last archived data.
    const result = await getArchivedProviderResponse(db, url, undefined, true);
    return result ? { ...result, body: new TextDecoder().decode(result.body), stale: true } : null;
  }
  const work = (async () => {
    try {
      const response = await read(url, ttl, { timeout: 6500, maxBytes, accept: "text/html,application/xhtml+xml" });
      if (!response.contentType?.match(/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i)) return null;
      return response;
    } catch (error) {
      if (error instanceof ProviderHttpError && (error.status === 403 || error.status === 429))
        blockedHosts.set(url.hostname, +now + ttl);
      if (failures.size >= 800) failures.delete(failures.keys().next().value ?? "");
      failures.set(url.href, +now + cool);
      const result = await getArchivedProviderResponse(db, url, undefined, true);
      return result ? { ...result, body: new TextDecoder().decode(result.body), stale: true } : null;
    }
  })();
  jobs.set(url.href, work);
  try {
    return await work;
  } finally {
    jobs.delete(url.href);
  }
}

export async function collectPublicForecastPages(db: Database, input: unknown, now = new Date(), publishers = defaultPublishers) {
  if (!publicPagesEnabled()) return [];
  const original = context(input, now);
  let enriched: Promise<PublisherPlace> | undefined;
  // Start coordinate-capable sources immediately. Name-based adapters share one optional locality lookup.
  return Promise.all(
    publishers.slice(0, 6).map(async (publisher): Promise<PublisherStatus> => {
      const id = publicPrefix + publisher.id,
        label = publisher.label;
      let place = original;
      let url = await address(publisher, place);
      if (!url && publisher.cityName) {
        place = await (enriched ??= enrichPublisherPlace(original));
        if (place !== original) url = await address(publisher, place);
      }
      if (!url) return { id, label, state: "unsupported" };
      try {
        const acquired = await capture(db, url, now);
        const result = acquired && unpack(publisher, acquired, place);
        const today = dateInZone(now, place.timezone);
        if (result?.rows.some((row) => row.date >= today)) return { id, label, state: "ready" };
        const recoveryQueued =
          !result && acquired && !acquired.stale
            ? await queuePublicPageRepair(db, publisher, place, url, acquired.body, now).catch(() => false)
            : false;
        return { id, label, state: "unavailable", ...(recoveryQueued && { recoveryQueued }) };
      } catch {
        return { id, label, state: "unavailable" };
      }
    }),
  );
}

export function isAutomaticPageSource(value: unknown) {
  return (
    publicPagesEnabled() && typeof value === "string" && defaultPublishers.some((publisher) => publicPrefix + publisher.id === value)
  );
}

const current = {
  time: null,
  temperature: null,
  apparentTemperature: null,
  windKmh: null,
  gustKmh: null,
  condition: null,
  daylight: null,
};

export async function automaticPageForecast(
  db: Database,
  input: unknown,
  history: boolean,
  now = new Date(),
  publishers = defaultPublishers,
) {
  const request = record(input);
  const publisher = publishers.find((item) => publicPrefix + item.id === request.forecastSource);
  if (!publisher || !publicPagesEnabled()) throw new WeeklyForecastEvolutionError("This public forecast source is not enabled.");
  let place = context(input, now),
    url = await address(publisher, place);
  const today = dateInZone(now, place.timezone);
  if (!url && publisher.cityName) {
    place = await enrichPublisherPlace(place);
    url = await address(publisher, place);
  }
  if (request.periodDate !== undefined)
    throw new WeeklyForecastEvolutionError("Public webpages currently provide daily forecasts only.");
  const end = request.end ?? today;
  if (typeof end !== "string" || !validDay(end) || end < "1940-01-01" || end > shiftDay(today, 10))
    throw new WeeklyForecastEvolutionError("Choose an available forecast date.");
  const source = publisher.label;
  const series = (response: Capture | null) => {
    if (!response) return [];
    return (unpack(publisher, response, place)?.rows ?? []).map((row) => ({
      ...row,
      gustKmh: null,
      rainMm: null,
      snowfallCm: null,
      precipitationMm: null,
      source,
      capturedAt: response.retrievedAt,
      sourceUrl: url?.href,
    }));
  };
  if (history) {
    const dates = Array.from({ length: 8 }, (_, i) => shiftDay(end, i - 7)).filter((date) => date >= "1940-01-01");
    const first = shiftDay(dates[0]!, -10);
    const receipts = url ? await getProviderCapturesByDate(db, url, place.timezone, first, today < end ? today : end) : [];
    const byDay = new Map(
      receipts.flatMap((entry) => {
        const day = availableDate(entry.retrievedAt, place.timezone);
        if (!day || Date.parse(entry.retrievedAt) > +now) return [];
        return [[day, series({ ...entry, body: new TextDecoder().decode(entry.body) })] as const];
      }),
    );
    const forecasts = Array.from({ length: 10 }, (_, i) => {
      const lead = i + 1;
      return { lead, days: dates.flatMap((date) => byDay.get(shiftDay(date, -lead))?.filter((row) => row.date === date) ?? []) };
    });
    return { source, dates, today, forecasts, actuals: [] };
  }
  const snapshot = url ? await capture(db, url, now) : null;
  return {
    source,
    current,
    hours: [],
    days: series(snapshot).filter((row) => row.date >= today && row.date <= shiftDay(today, 10)),
    stale: snapshot?.stale === true,
    retrievedAt: snapshot?.retrievedAt,
    terrainElevationM: null,
  };
}
