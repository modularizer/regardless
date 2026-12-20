/** City context for publisher slugs. Never substitute a distant city for a selected pin. */
import { items, record } from "../model.js";
import { getSource, sourceURL } from "../upstream.js";
import type { PublisherPlace } from "./types.js";

const nameOf = (entry: unknown) => {
  const name = record(entry).NAME;
  return typeof name === "string" && /^[\p{L}\p{M}\p{N} .,'’-]{1,100}$/u.test(name) ? name.trim() : null;
};
export function censusLocality(body: string) {
  const geographies = record(record(record(JSON.parse(body)).result).geographies);
  const city = [...items(geographies["Incorporated Places"]), ...items(geographies["Census Designated Places"])]
    .map(nameOf)
    .find(Boolean);
  const state = items(geographies.States).map(nameOf).find(Boolean);
  return city && state
    ? {
        name: city.replace(/ (?:city|town|village|borough|CDP)$/i, ""),
        region: state + ", United States",
      }
    : null;
}
export async function enrichPublisherPlace(place: PublisherPlace, read = getSource): Promise<PublisherPlace> {
  const named = place.name && !/^(?:near me|selected location|pinned location|\d)/i.test(place.name);
  if ((named && place.region) || place.latitude < 18 || place.latitude > 72 || place.longitude < -169 || place.longitude > -64)
    return place;
  try {
    const url = sourceURL("https://geocoding.geo.census.gov/geocoder/geographies/coordinates", {
      x: place.longitude.toFixed(2),
      y: place.latitude.toFixed(2),
      benchmark: "Public_AR_Current",
      vintage: "Current_Current",
      format: "json",
    });
    const { body } = await read(url, 7 * 86_400_000, { maxBytes: 512_000, timeout: 4500 });
    const city = censusLocality(body);
    return city ? { ...place, ...city } : place;
  } catch {
    return place;
  }
}
