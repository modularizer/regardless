/** Selected day, page elements and formatting shared by the weather log modules. */

/** Local-archive personal observations and forecasts, separate from model data. */
export const get = (id) => document.getElementById(id);

export const fields = [
  ["temperatureC", "Temperature", "°C", "°F", (x) => (x - 32) / 1.8, (x) => x * 1.8 + 32],
  ["apparentTemperatureC", "Feels like (reported)", "°C", "°F", (x) => (x - 32) / 1.8, (x) => x * 1.8 + 32],
  ["precipitationMm", "Precip. amount", "mm", "in", (x) => x * 25.4, (x) => x / 25.4],
  ["precipitationProbabilityPct", "Rain / snow chance", "%", "%", (x) => x, (x) => x],
  ["windSpeedKmh", "Wind speed", "km/h", "mph", (x) => x * 1.609344, (x) => x / 1.609344],
  ["humidityPct", "Humidity", "%", "%", (x) => x, (x) => x],
  ["visibilityKm", "Visibility", "km", "mi", (x) => x * 1.609344, (x) => x / 1.609344],
  ["snowDepthCm", "Snow depth", "cm", "in", (x) => x * 2.54, (x) => x / 2.54],
];

export const comfortLabels = new Map([
  ["cold", "Cold"],
  ["just-right", "Just right"],
  ["warm", "Warm"],
]);

export const layerFields = [
  ["layersKeptOn", "Kept on"],
  ["layersTakenOff", "Took off"],
  ["layersAdded", "Added"],
];

export const garments = [
  ["base", "Shirt", "M8 4l4 2 4-2 5 3-3 5h-2v8H8v-8H6L3 7z"],
  ["pants", "Pants", "M6 4h12l2 16h-5l-3-9-3 9H4z"],
  ["fleece", "Fleece", "M8 5l2-2h4l2 2 3 2 3 11-4 1-2-6v7H8v-7l-2 6-4-1L5 7zM12 4v16"],
  ["shell", "Rain shell", "M8 6Q8 2 12 2t4 4l3 2 3 11-4 1-2-6v7H8v-7l-2 6-4-1L5 8zM10 6l2 3 2-3m-2 3v12"],
  ["vest", "Vest", "M7 4h3l2 5 2-5h3v5l2 3v8H5v-8l2-3zM12 9v11"],
  ["beanie", "Beanie", "M5 15v-2a7 7 0 1 1 14 0v2M4 15h16v4H4z"],
  ["gloves", "Gloves", "M8 20l-3-5q-2-4 0-5 1-1 3 2V6q0-2 2-2t2 2v4l1-5q1-2 3-1l-1 6 1-3q1-2 3-1l-1 7-2 7z"],
  ["boots", "Boots", "M7 4h7l1 8 5 3q1 1 1 4H3v-4l3-2zM7 8h7m-7 3h8M3 17h18"],
];

export const outfitFields = [
  ["wear", "Wore", "clothing"],
  ["kept", "Kept on", "layersKeptOn"],
  ["removed", "Took off", "layersTakenOff"],
  ["added", "Added", "layersAdded"],
];

export const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export const pane = () => get("personal-weather-pane");

export const status = () => get("personal-weather-status");

export const dialog = () => get("personal-weather-dialog");

export const actions = () => get("personal-weather-actions");

export const day = () => get("personal-weather-day");

export const dayControls = () => get("personal-weather-day-controls");

export const list = () => get("personal-weather-entries");

export const feedback = () => get("personal-weather-feedback");

export function node(tag, text, className) {
  const value = document.createElement(tag);
  value.textContent = text;
  if (className) value.className = className;
  return value;
}

export function localFieldValue(instant, timeZone) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const at = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${at.year}-${at.month}-${at.day}T${at.hour}:${at.minute}`;
}

export function localDisplay(input, timeZone) {
  const instant = new Date(input);
  return Number.isFinite(instant.valueOf())
    ? new Intl.DateTimeFormat(undefined, {
        timeZone,
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      }).format(instant)
    : "Time unavailable";
}

export function query({ latitude, longitude, timezone, date }) {
  return new URLSearchParams({ latitude, longitude, timezone, date }).toString();
}

export function numericText(v, field, units) {
  return number.format(units === "us" ? field[4](v) : v) + " " + (units === "us" ? field[3] : field[2]);
}

/** Values that more than one module assigns. */
export const shared = {
  select: () => ({}),
  selectedHour: undefined,
  request: undefined,
  loadedKey: undefined,
  entries: undefined,
  context: undefined,
  kind: undefined,
  pending: undefined,
  retry: undefined,
  mainSelectionKey: undefined,
  truncated: false,
  saving: false,
  selectedGarment: "base",
  editing: undefined,
  editTrigger: undefined,
  wardrobeTarget: undefined,
  wardrobeRequest: undefined,
};
