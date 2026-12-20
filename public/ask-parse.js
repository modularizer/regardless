/** Read a typed question into a request, and fetch its data. */
import { $, leadWords, shared } from "./ask-state.js";
import { profileFetch } from "./household.js";

export async function fetchData(path, signal, payload) {
  const headers = { Accept: "application/json" };
  if (payload) {
    headers["Content-Type"] = "application/json";
    headers["X-Regardless-Local"] = "1";
  }
  const response = await profileFetch("./" + path, {
    signal,
    cache: "no-store",
    headers,
    ...(payload ? { method: "POST", body: JSON.stringify(payload) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof data?.error === "string" && data.error.length < 230 ? data.error : null;
    throw new Error(
      detail ??
        ([403, 503].includes(response.status)
          ? "This question needs the local archive or an available source."
          : "Couldn’t get a verified answer."),
    );
  }
  if (!data || typeof data !== "object") throw new Error("No verified result was returned.");
  return data;
}

export function structuredQuery(text) {
  return /^(?:-?[a-z_][a-z0-9_-]*):/i.test(text.trim()) || /(?:^|\s)-?(?:date|day|metric|source|hours?|value):/i.test(text);
}

export function parse(inputText) {
  if (structuredQuery(inputText)) return "history";
  const question = inputText.toLowerCase();
  const snow = /\b(snow\w*|flakes)\b/.test(question);
  const outfit = /\b(wear|worn|clothes|clothing|outfit|dress|jacket|layer\w*)\b/.test(question);
  const skill = /\b(accurate|accuracy|comparison|compare|right|held up|matched|reliable|reliability|verified)\b/.test(question);
  if (snow && skill) return outfit ? null : "snow";
  const date =
    /\b(yesterday|last|ago|on (?:the |a )?\d|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|previous|past|january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(
      question,
    );
  const historicalAsk = /\b(was|were|did|recorded|historical|history)\b/.test(question);
  const weather =
    /\b(weather|temperatures?|temps?|winds?|windy|gusts?|humidity|fog|rain\w*|precip\w*|snow\w*|cold|hot|warm|freezing|heat|wet|showers|clouds?|hail)\b/.test(
      question,
    );
  if (outfit) return "outfit";
  if (date && (weather || historicalAsk) && (!snow || historicalAsk || !/\bforecasts?\b/.test(question))) return "history";
  if (historicalAsk && weather && (!snow || !/\bforecasts?\b/.test(question))) return "history";
  return snow ? "snow" : null;
}

export const leadPattern =
  /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:-\s*)?days?\s+(?:ahead|out|before|in advance)\b/i;

export function detectLead(text) {
  const token = leadPattern.exec(text)?.[1]?.toLowerCase();
  if (!token) return shared.selectedLead;
  return /^\d+$/.test(token) ? Number(token) : leadWords.indexOf(token);
}

export function explicitTemperature(text) {
  const match = /(?:^|[^\w])(-?\d+(?:\.\d+)?)\s*(?:°\s*|degrees?\s+)?(fahrenheit|celsius|f|c)\b/i.exec(text);
  if (!match) return undefined;
  const value = Number(match[1]);
  return /^f/i.test(match[2]) ? (value - 32) / 1.8 : value;
}

export function outfitPayload(text) {
  const { latitude, longitude, timezone } = shared.location;
  const payload = { latitude, longitude, timezone };
  const activity =
    $("ask-activity").value.trim() ||
    /\bfor\s+(?:some\s+)?(walking|hiking|running|biking|cycling|skiing|snowboarding|gardening)\b/i.exec(text)?.[1];
  if (activity) payload.activity = activity;
  for (const [id, key] of [
    ["ask-temperature", "temperatureC"],
    ["ask-wind", "windSpeedKmh"],
    ["ask-precipitation", "precipitationMm"],
  ]) {
    const field = $(id);
    if (field.value && Number.isFinite(field.valueAsNumber)) payload[key] = field.valueAsNumber;
  }
  const temperature = explicitTemperature(text);
  if (payload.temperatureC === undefined && Number.isFinite(temperature)) payload.temperatureC = temperature;
  return payload;
}
