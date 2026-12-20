import { publicWeatherIntent } from "./ask-public-weather.js";
import { askCalendarDate } from "./ask-context.js";

export function viewMode(text, today) {
  if (
    (/\b(?:weather|temperature|forecast|snow|rain|warmer|colder)\b/i.test(text) ||
      /\bcompare\b.*\btoday\b|\btoday\b.*\bcompare\b/i.test(text)) &&
    /\b(?:this day|same (?:calendar )?(?:day|date)|today .*?(?:last year|years ago|decade)|decade average|past decade)\b/i.test(text) &&
    !/^(?:please )?(?:record|log|save|note)\b/i.test(text)
  )
    return "same-date-weather";
  const reportMode = publicWeatherIntent(text);
  if (reportMode) return reportMode;
  if (
    /^\s*(?:configure forecast trust|reset forecast trust|learn (?:forecast|source) (?:trust|weights)|stop learning forecast (?:trust|weights)|use manual forecast trust|trust .+ (?:twice|three times|half) as much)\b/i.test(
      text,
    )
  )
    return "configure-trust";
  if (/\b(?:show|list|what)\b.*\b(?:source|forecast) trust rules\b/i.test(text)) return "forecast-trust";
  if (
    /\b(?:forecast|forecasts)\b/i.test(text) &&
    /\b(?:blend|blended|average|averaged|confidence|uncertain|uncertainty|how confident|how sure)\b/i.test(text)
  )
    return "forecast-blend";

  if (
    /\b(?:feels?[- ]like|apparent temperature|does it feel like)\b/i.test(text) &&
    /\b(?:now|currently|outside|this hour)\b/i.test(text) &&
    !/^(?:please )?(?:record|log|save|note)\b/i.test(text)
  )
    return "forecast-now";
  if (/^\s*(?:it )?felt like\s+-?\d/i.test(text)) return "draft";
  if (/\b(?:notify me|alert me|watch for|let me know)\b/i.test(text) && /\bforecast\b.*\bchang(?:e|es|ed)\b/i.test(text))
    return "forecast-watch";
  if (
    /\b(?:sources?|models?|providers?)\b/i.test(text) &&
    /\bforecasts?\b/i.test(text) &&
    /\b(?:compare|differ|difference|differs|disagree|each)\b/i.test(text)
  )
    return "forecast-sources";
  if (
    /\b(?:alerts?|notices|notifications|inbox)\b/i.test(text) &&
    /\b(?:forecast|weather|watch)\b/i.test(text) &&
    !/\b(?:notify|alert me|set up|create|watch for)\b/i.test(text)
  )
    return "forecast-notices";
  if (
    /\b(?:forecast|forecasts|predict|predicted)\b/i.test(text) &&
    /\b(?:next (?:seven|7) days|(?:the )?next week|week ahead)\b/i.test(text) &&
    /\b(?:changed?|evolved?|history|earlier|compare|previous|revisions?)\b/i.test(text)
  )
    return "forecast-week";
  if (
    /\b(?:forecast|forecasts|predict|predicted)\b/i.test(text) &&
    /\b(?:right now|this hour|current conditions|happening now)\b/i.test(text) &&
    /\b(?:say|said|what did|earlier|history|compare|changed|past)\b/i.test(text)
  )
    return "forecast-now";

  if (/\b(?:add|connect|set up)\b.*\b(?:source|webcam|sensor|feed|scraper|scraping)\b/i.test(text)) return "source";
  if (/\b(?:show|find|search|my|saved)\b.*\bcustom reports?\b/i.test(text)) return "reports";
  if (/\b(?:my|show|list|what)\b.*\bcheck[ -]?ins\b/i.test(text) && !/\b(schedule|remind|set)\b/i.test(text)) return "checkins";
  if (/\b(?:remind me|schedule|set up)\b.*\b(?:check[ -]?in|check|log|record|observe)/i.test(text)) return "checkin";
  if (/^(?:please )?(?:record|log|save|note)(?: that| an observation| this|\s|$)/i.test(text)) return "draft";
  if (
    !/\?\s*$|^\s*(?:what|when|where|who|why|how|do|did|can|could|should|was|were)\b/i.test(text) &&
    /\b(?:wore|was wearing)\b/i.test(text)
  )
    return "draft";
  if (/\b(aurora|northern lights)\b/i.test(text)) return "aurora";
  if (/\b(sunrise|sunset|moon(?: phase)?|moonlight|daylight hours)\b|\b(?:sun (?:rise|set)|rise of the sun|set of the sun)\b/i.test(text))
    return "sky";
  if (/\b(?:how crowded|crowds?|parking|groom(?:ed|ing)|trail (?:reports?|conditions?))\b/i.test(text))
    return /groom/i.test(text) ? "grooming" : "trails";
  if (/\bforecast\b/i.test(text) && !/\b(accurat|history|archived|right|relia|old|past|last|ahead|compare)\w*\b/i.test(text))
    return "forecast";
  const date = askCalendarDate(text, today);
  if (
    date &&
    date >= today &&
    /\b(weather|snow|rain|temperatures?|cold|warm|hot|wind|cloudy)\w*\b/i.test(text) &&
    !/\b(wear|worn|layer|accuracy|right)\b/i.test(text)
  )
    return "forecast";
  if (/\b(weather|temperature|rain|snow|wind)\b/i.test(text) && /\b(?:what(?:’s|'s| is)|will|going to)\b/i.test(text) && !date)
    return "forecast";
}
