/** Map upstream weather descriptions without inferring conditions from temperature or rain totals. */
export const conditionNames = {
  clear: "Clear",
  night: "Clear night",
  mostlyClear: "Mostly clear",
  partlyCloudy: "Partly cloudy",
  partlyCloudyNight: "Partly cloudy night",
  overcast: "Overcast",
  fog: "Fog",
  rimeFog: "Freezing fog",
  drizzle: "Drizzle",
  freezingDrizzle: "Freezing drizzle",
  rain: "Rain",
  heavyRain: "Heavy rain",
  freezingRain: "Freezing rain",
  showers: "Rain showers",
  sleet: "Sleet",
  snow: "Snow",
  heavySnow: "Heavy snow",
  snowGrains: "Snow grains",
  snowShowers: "Snow showers",
  thunder: "Thunderstorm",
  hail: "Thunderstorm with hail",
  thunderSnow: "Thunder with snow",
  thunderSleet: "Thunder with sleet",
} as const;
export type Condition = keyof typeof conditionNames;
export function wmoCondition(value: unknown): Condition | undefined {
  if (typeof value !== "number" || !Number.isInteger(value)) return undefined;
  if (value === 0) return "clear";
  if (value === 1) return "mostlyClear";
  if (value === 2) return "partlyCloudy";
  if (value === 3) return "overcast";
  if (value === 45) return "fog";
  if (value === 48) return "rimeFog";
  if ([51, 53, 55].includes(value)) return "drizzle";
  if ([56, 57].includes(value)) return "freezingDrizzle";
  if ([61, 63].includes(value)) return "rain";
  if (value === 65) return "heavyRain";
  if ([66, 67].includes(value)) return "freezingRain";
  if ([71, 73].includes(value)) return "snow";
  if (value === 75) return "heavySnow";
  if (value === 77) return "snowGrains";
  if ([80, 81, 82].includes(value)) return "showers";
  if ([85, 86].includes(value)) return "snowShowers";
  if (value === 95) return "thunder";
  if ([96, 99].includes(value)) return "hail";
  return undefined;
}
export function metCondition(value: unknown): Condition | undefined {
  if (typeof value !== "string") return undefined;
  const [raw, day] = value.split("_");
  const symbol = raw?.replace(/^lightssleet/, "lightsleet").replace(/^lightssnow/, "lightsnow");
  const night = day === "night" || day === "polartwilight";
  if (!symbol) return undefined;
  if (symbol === "clearsky") return night ? "night" : "clear";
  if (symbol === "fair") return night ? "partlyCloudyNight" : "mostlyClear";
  if (symbol === "partlycloudy") return night ? "partlyCloudyNight" : "partlyCloudy";
  if (symbol === "cloudy") return "overcast";
  if (symbol === "fog") return "fog";
  if (/^(light|heavy)?(rain|sleet|snow)(showers)?(andthunder)?$/.test(symbol)) {
    if (symbol.includes("thunder")) return symbol.includes("snow") ? "thunderSnow" : symbol.includes("sleet") ? "thunderSleet" : "thunder";
    if (symbol.includes("sleet")) return "sleet";
    if (symbol.includes("snow")) return symbol.includes("showers") ? "snowShowers" : symbol.startsWith("heavy") ? "heavySnow" : "snow";
    return symbol.includes("showers") ? "showers" : symbol.startsWith("heavy") ? "heavyRain" : "rain";
  }
  return undefined;
}
