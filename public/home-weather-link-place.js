/** Resolve explicitly shared locations through the existing place lookup endpoints. */
import { validWeatherPlace } from "./local-weather-location.js";

const normalized = (value) =>
  value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
const initials = (value) =>
  value
    .split(" ")
    .map((word) => word[0])
    .join("");
const abbreviation = Object.fromEntries((
  "al:alabama|ak:alaska|az:arizona|ar:arkansas|ca:california|co:colorado|ct:connecticut|de:delaware|dc:district of columbia|" +
  "fl:florida|ga:georgia|hi:hawaii|id:idaho|il:illinois|in:indiana|ia:iowa|ks:kansas|ky:kentucky|la:louisiana|" +
  "me:maine|md:maryland|ma:massachusetts|mi:michigan|mn:minnesota|ms:mississippi|mo:missouri|mt:montana|ne:nebraska|nv:nevada|" +
  "nh:new hampshire|nj:new jersey|nm:new mexico|ny:new york|nc:north carolina|nd:north dakota|oh:ohio|ok:oklahoma|or:oregon|" +
  "pa:pennsylvania|ri:rhode island|sc:south carolina|sd:south dakota|tn:tennessee|tx:texas|ut:utah|vt:vermont|va:virginia|" +
  "wa:washington|wv:west virginia|wi:wisconsin|wy:wyoming|us:united states|usa:united states|uk:united kingdom"
).split("|").map(pair => pair.split(":")));

const cityCode = /^PPL(?:A[2-5]?|C|G)?$/;
const importantSeat = /^PPL(?:A|C|G)$/;
const neighborhood = /^(?:PPLX|PPLQ|PPLH)$/;

function prominentCity(candidates) {
  const ranked = candidates.filter(row => cityCode.test(row.featureCode) && row.population >= 100_000)
    .sort((a,b) => b.population - a.population);
  const leader = ranked[0];
  if (!leader) return null;
  for (const other of candidates) {
    if (other === leader) continue;
    if (other.population != null) {
      // Ranking by response order alone or a small population gap is unsafe.
      if (leader.population < 10 * other.population) return null;
    } else if (!other.featureCode || importantSeat.test(other.featureCode) ||
      // A city without a reported population is not assumed tiny. But a
      // minor administrative seat (PPLA2–5) needn't veto overwhelming
      // evidence for a metro over half a million residents.
      (cityCode.test(other.featureCode) && leader.population < 500_000) ||
      (other.featureCode.startsWith("PPL") && !neighborhood.test(other.featureCode) && !cityCode.test(other.featureCode))) {
      return null;
    }
  }
  return leader.place;
}

export const resolvedPlaceLabel = (place) => [place.name, place.region].filter(Boolean).join(", ");

export async function resolveLinkPlace(location, read, signal) {
  if (location.invalid) throw new Error("This location link is invalid.");
  if (location.kind === "at") {
    const { latitude, longitude } = location;
    const result = await read("resolvePoint", { latitude, longitude }, signal);
    const place = validWeatherPlace({ ...result, latitude, longitude, terrainLookup: true });
    return place ? [place] : [];
  }
  const [name, ...qualifiers] = location.names;
  if (location.kind === "address") {
    const result = await read("findAddress", { address: location.names.join(", ") }, signal);
    return (Array.isArray(result) ? result : [result]).map((item) => validWeatherPlace({ ...item, terrainLookup: true })).filter(Boolean);
  }
  const result = await read("searchPlaces", { name }, signal);
  if (!Array.isArray(result)) return [];
  const found = new Map();
  for (const raw of result) {
    const match = validWeatherPlace(raw);
    if (!match) continue;
    const regions = match.region.split(",").map(normalized);
    const disambiguated = qualifiers.every((value) => {
      const q = normalized(value);
      return regions.some((region) => q === region || abbreviation[q] === region || (q.length >= 2 && q === initials(region)));
    });
    const exact=normalized(name), returned=normalized(match.name);
    const suffix=returned.startsWith(exact+" ") ? returned.slice(exact.length+1).replaceAll(" ","") : "";
    // Providers sometimes append the administrative abbreviation to the city
    // name itself (e.g. "Washington D.C."). Require the independently matched
    // region and an exact suffix, never a partial city-name match.
    const qualifiedName=suffix && qualifiers.some(value=>{
      const q=normalized(value);
      return [q,abbreviation[q]].some(alias=>alias?.replaceAll(" ","")===suffix);
    });
    if ((returned===exact || qualifiedName) && disambiguated) {
      const population = Number.isSafeInteger(raw.population) && raw.population > 0 ? raw.population : null;
      const featureCode = typeof raw.featureCode === "string" ? raw.featureCode : "";
      const key = match.latitude.toFixed(3) + "/" + match.longitude.toFixed(3);
      if (!found.has(key) || (found.get(key).population ?? 0) < (population ?? 0))
        found.set(key, { place:match, population, featureCode });
    }
  }
  const choices = [...found.values()];
  const defaultCity = !qualifiers.length && choices.length > 1 ? prominentCity(choices) : null;
  return defaultCity ? [defaultCity] : choices.map(row=>row.place);
}


// A wave query can resolve a genuine name tie when only one candidate has
// verified nearby offshore coverage. A failed provider read is not evidence
// that a candidate is inland, and explicit qualifiers are never overridden.
export async function resolveMarineLinkPlace(location, read, signal, dateForPlace) {
  if(location.kind==="in" && location.names.length<=2 && location.names[0]){
    const [name,state]=location.names, stateCode=state && /^[a-z]{2}$/i.test(state) ? state : null;
    if(!state || stateCode){
      const result=await read("homeSurfForecast",{beachName:name,...(stateCode ? {beachState:stateCode} : {})},signal).catch(()=>null);
      signal?.throwIfAborted();
      const beaches=(Array.isArray(result?.beaches) ? result.beaches : []).map(validWeatherPlace).filter(Boolean);
      if(beaches.length)return beaches;
    }
  }
  const choices=await resolveLinkPlace(location,read,signal);
  if(location.kind!=="in" || location.names.length!==1 || choices.length<2 || choices.length>4) return choices;
  const availability=await Promise.allSettled(choices.map(async place=>{
    const context=await read("homeForecastContext",{kind:"marine",latitude:place.latitude,longitude:place.longitude,timezone:place.timezone},signal);
    if(!context?.dates || typeof context.dates!=="object") throw new Error("Marine coverage not checked.");
    return Array.isArray(context.dates[dateForPlace(place)]) &&
      context.dates[dateForPlace(place)].some(row=>Number.isFinite(row?.[2]) && row[2]>=0);
  }));
  if(signal?.aborted) return choices;
  if(availability.some(outcome=>outcome.status==="rejected")) return choices;
  const coastal=choices.filter((_,index)=>availability[index].value);
  return coastal.length===1 ? coastal : coastal.length ? coastal : choices;
}
