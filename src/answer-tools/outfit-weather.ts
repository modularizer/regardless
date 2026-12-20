/** Hosted transport for shared forecast-backed outfit advice. */
import { exploreDay } from "../weather/explore.js";
import type { Database } from "../storage/database.js";
import { suggestOutfit } from "./outfit.js";
import { outfitAnswerWith } from "./outfit-weather-domain.js";
export { closestForecast, OutfitWeatherUnavailable } from "./outfit-weather-domain.js";

export const outfitAnswer = (db: Database, input: unknown, now = new Date(), load = exploreDay) =>
  outfitAnswerWith(input, value => suggestOutfit(db, value), now, load);
