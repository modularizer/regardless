/** Use one interpretation for the cells, forecast art and weather details. */
const snowCode = (code) => /snow/i.test(code ?? "");
const rainCode = (code) => /rain|showers|drizzle/i.test(code ?? "") && !/snow|freezing/i.test(code ?? "");

export function forecastPrecipitation(day = {}) {
  const raw = day?.recap?.condition ?? day?.condition ?? "";
  // Some older cached records and station descriptions use the cloudy alias.
  const original = /^cloudy$/i.test(raw) ? "overcast" : raw;
  const times = new Set((day?.stormTiming ?? []).map(({ kind }) => kind));
  // Ground gain is not a snowfall measurement. A daily WMO code is a
  // condition summary, not an amount or an hourly precipitation breakdown.
  const snow = day?.snowfallCm > 0 || times.has("snow") ||
    (!Number.isFinite(day?.snowfallCm) && !times.has("rain") && snowCode(original));
  const rain = day?.rainMm > 0 || times.has("rain") || rainCode(original);
  const ice = times.has("ice") || /freezing|sleet|ice/i.test(original);
  const thunder = times.has("thunder") || /thunder|hail/i.test(original);
  const condition = snowCode(original) && !snow ? (rain ? "rain" : thunder ? "thunder" : ice ? "sleet" : "overcast")
    : snow && !snowCode(original) && !thunder && !ice ? "snow"
    : rain && !rainCode(original) && !snow && !thunder && !ice ? "rain" : original;
  return {
    condition, rain, snow, ice, thunder,
    kinds: [...(rain ? ["rain"] : []), ...(snow ? ["snow"] : []), ...(ice ? ["ice"] : []), ...(thunder ? ["thunder"] : [])],
  };
}

export const relevantAirQuality = (value) => Number.isFinite(value) && Math.round(value) > 100;

export function homeForecastIconReading(day) {
  const { condition, rain, snow, ice, thunder } = forecastPrecipitation(day);
  return {
    ...day,
    airQualityIndex: relevantAirQuality(day?.airQualityIndex) ? day.airQualityIndex : undefined,
    airQualityMark: "dot",
    condition: condition || (day?.denseFog ? "fog" : ""),
    // A mixed forecast over a day does not imply sleet at a given hour.
    ...(rain && snow && !ice && !thunder ? { precipType: "rainAndSnow" } : {}),
    rainfallMm: day?.rainMm,
    snowfallCm: day?.snowfallCm,
  };
}
