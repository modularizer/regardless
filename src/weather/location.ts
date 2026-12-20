/** Exact user-selected coordinates, US Census street matches and NOAA aviation station identifiers. */
import { browserOfflineArchive } from "./provider-archive.js";
import { items, numberOrNull, record, type Place } from "./model.js";
import { getSource, sourceURL } from "./upstream.js";

const hourMs = 3_600_000;
const maxResults = 3;
const censusRequests: number[] = [];

function validPoint(latitude: unknown, longitude: unknown): latitude is number {
  return (
    typeof latitude === "number" &&
    Number.isFinite(latitude) &&
    Math.abs(latitude) <= 90 &&
    typeof longitude === "number" &&
    Number.isFinite(longitude) &&
    Math.abs(longitude) <= 180
  );
}

/** Do not cache or log raw addresses; lookups are region-scoped provider requests. */
async function lookupJSON(url: URL, label: string, requests: number[]): Promise<unknown> {
  const now = Date.now();
  while (requests[0] !== undefined && requests[0] <= now - 60_000) requests.shift();
  if (requests.length >= 20) throw new Error(label + " lookup is temporarily busy");
  requests.push(now);
  const response = await fetch(url, {
    signal: AbortSignal.timeout(12_000),
    redirect: "error",
    ...(browserOfflineArchive
      ? { credentials: "omit" }
      : { headers: { "User-Agent": "Regardless/0.1 (+https://github.com/modularizer/regardless)" } }),
  });
  if (response.status === 204) return null;
  if (!response.ok || !response.body) throw new Error(label + " returned " + response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0,
    body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 128_000) {
        await reader.cancel();
        throw new Error(label + " response exceeded size limit");
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(body + decoder.decode());
}

export async function resolvePoint(latitude: number, longitude: number, label?: string): Promise<Place> {
  if (!validPoint(latitude, longitude)) throw new Error("Invalid coordinates");
  const result = await getSource(
    sourceURL("https://api.open-meteo.com/v1/forecast", {
      latitude,
      longitude,
      timezone: "auto",
      forecast_days: 1,
      current: "temperature_2m",
    }),
    6 * hourMs,
  );
  const timezone = record(JSON.parse(result.body)).timezone;
  if (typeof timezone !== "string" || !timezone || timezone.length > 64) throw new Error("Timezone lookup returned no timezone");
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch (error) {
    throw new Error("Timezone lookup returned an invalid timezone", { cause: error });
  }
  return {
    name: label?.trim().slice(0, 160) || latitude.toFixed(4) + ", " + longitude.toFixed(4),
    region: "",
    latitude,
    longitude,
    timezone,
  };
}

export async function findAddress(address: string): Promise<Place[]> {
  if (typeof address !== "string" || /[\u0000-\u001f\u007f]/.test(address)) throw new Error("Invalid street address");
  const input = address.trim();
  if (input.length < 6 || input.length > 200 || !/\d/.test(input)) throw new Error("Enter a full U.S. street address");
  const data = await lookupJSON(
    sourceURL("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress", {
      address: input,
      benchmark: "Public_AR_Current",
      format: "json",
    }),
    "US Census geocoder",
    censusRequests,
  );
  if (data === null) return [];
  const matches = record(record(data).result).addressMatches;
  if (!Array.isArray(matches)) throw new Error("Unexpected US Census geocoder response");
  const unique = new Set<string>();
  const candidates = items(matches)
    .flatMap((raw) => {
      const match = record(raw),
        coordinates = record(match.coordinates),
        fields = record(match.addressComponents);
      const latitude = numberOrNull(coordinates.y),
        longitude = numberOrNull(coordinates.x),
        name = match.matchedAddress;
      if (
        latitude === null ||
        longitude === null ||
        !validPoint(latitude, longitude) ||
        typeof name !== "string" ||
        !name.trim() ||
        unique.has(latitude + "," + longitude)
      )
        return [];
      unique.add(latitude + "," + longitude);
      const region = [fields.city, fields.state]
        .filter((x) => typeof x === "string" && x)
        .join(", ")
        .slice(0, 100);
      return [{ latitude, longitude, name, region }];
    })
    .slice(0, maxResults);
  return Promise.all(candidates.map(async (p) => ({ ...(await resolvePoint(p.latitude, p.longitude, p.name)), region: p.region })));
}

export async function findStation(code: string): Promise<Place[]> {
  const id = typeof code === "string" ? code.trim().toUpperCase() : "";
  if (!/^[A-Z]{4}$/.test(id)) throw new Error("Enter a four-letter ICAO station code, such as KSEA");
  const reply = await getSource(sourceURL("https://aviationweather.gov/api/data/stationinfo", { ids: id, format: "json" }), 6 * hourMs, {
    maxBytes: 128_000,
    timeout: 12_000,
  });
  const data: unknown = reply.status === 204 ? null : JSON.parse(reply.body);
  if (data === null) return [];
  if (!Array.isArray(data)) throw new Error("Unexpected NOAA Aviation Weather response");
  const station = items(data)
    .map(record)
    .find((s) => s.icaoId === id);
  if (!station) return [];
  const latitude = numberOrNull(station.lat),
    longitude = numberOrNull(station.lon);
  if (latitude === null || longitude === null || !validPoint(latitude, longitude))
    throw new Error("NOAA station returned invalid coordinates");
  const region = [station.state, station.country]
    .filter((x) => typeof x === "string" && x)
    .join(", ")
    .slice(0, 100);
  const name = typeof station.site === "string" && station.site.trim() ? id + " · " + station.site.trim() : id;
  return [{ ...(await resolvePoint(latitude, longitude, name)), region }];
}

