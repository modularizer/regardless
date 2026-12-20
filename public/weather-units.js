import { activeProfile } from "./household.js";

/** Display preferences are scoped to the selected profile on this browser. Raw data remains in source units. */
const storageKey = (profile) => "regardless.weather-units.v1:" + profile;

export function readWeatherUnits(profile = activeProfile()) {
  try {
    return { temperature: globalThis.localStorage?.getItem(storageKey(profile)) === "c" ? "c" : "f" };
  } catch {
    return { temperature: "f" };
  }
}

export function setWeatherTemperatureUnit(temperature, profile = activeProfile()) {
  if (temperature !== "f" && temperature !== "c") return false;
  if (temperature === readWeatherUnits(profile).temperature) return true;
  try {
    globalThis.localStorage.setItem(storageKey(profile), temperature);
  } catch {
    return false;
  }
  globalThis.document?.dispatchEvent(new CustomEvent("weather-unit-change", {
    detail: { profile, units: { temperature } },
  }));
  return true;
}

export function displayWeatherTemperature(celsius) {
  return Number.isFinite(celsius) ? readWeatherUnits().temperature === "c" ? celsius : celsius * 1.8 + 32 : NaN;
}

export function weatherTemperatureSuffix() {
  return readWeatherUnits().temperature.toUpperCase();
}
