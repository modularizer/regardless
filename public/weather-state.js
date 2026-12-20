/** Selected place, date and forecast data shared by the weather explorer modules. */
import { iconStyle, readIconStyle } from "./icon-style.js";
import { initialWeatherPlace } from "./local-weather-location.js";

export const $ = (id) => document.getElementById(id);

export let recapStyle;

export const shortNames = {
  gfs_seamless: "GFS",
  ecmwf_ifs025: "ECMWF",
  icon_seamless: "ICON",
  gem_seamless: "GEM",
  jma_seamless: "JMA",
  ukmo_seamless: "UKMO",
  met: "MET",
  era5: "ERA5",
};

export const colors = ["#16664d", "#9b431d", "#3756a1", "#903c83", "#317269", "#aa6419", "#56642b"];

export const providerColors = new Map();

export const dayInput = $("day"),
  point = $("point"),
  content = $("content");

export const savedPlace = initialWeatherPlace();

export const dayISO = (date, zone) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

export const fullDate = (date) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeZone: "UTC" }).format(new Date(date + "T12:00:00Z"));

export const shortTime = (instant) =>
  new Intl.DateTimeFormat(undefined, { timeZone: state.place?.timezone, hour: "numeric" }).format(instant);

export const fullTime = (instant) =>
  new Intl.DateTimeFormat(undefined, { timeZone: state.place?.timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(
    instant,
  );

export const webcamSelection = () => ({ ...state.place, date: state.place ? dayInput.value : undefined });

export const past = () => dayInput.value < dayISO(new Date(), state.place?.timezone);

export const shift = (date, n) => new Date(Date.parse(date + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

export const cell = (tag, text) => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};

export const get = async (path, params, signal) => {
  const r = await fetch("./" + path + "?" + new URLSearchParams(params), { signal, headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error("Request failed (" + r.status + "). Try again.");
  return r.json();
};

function unit(value, delta = false) {
  if ($("units").value === "metric") return [value, state.data.unit];
  if (state.data.metric === "temperature_2m") return [value * 1.8 + (delta ? 0 : 32), "°F"];
  if (state.data.metric === "wind_speed_10m") return [value / 1.609344, "mph"];
  return [value / 25.4, "in"];
}

export function show(value, delta = false) {
  if (value === null || !Number.isFinite(value)) return "—";
  const [n, u] = unit(value, delta);
  return n.toFixed(state.data.metric === "precipitation" && u === "in" ? 2 : 1) + (u.startsWith("°") ? "" : " ") + u;
}

/** Values that more than one module assigns. */
export const state = {
  place: savedPlace,
  data: undefined,
  forecastRequest: undefined,
  searchRequest: undefined,
  hidden: new Set(),
  archiveHour: undefined,
  captureId: undefined,
  longRun: undefined,
  longKey: undefined,
  longSeries: [],
  localArchive: false,
  playback: undefined,
  openWorkspace: "forecast-panel",
};

export function loadRecapStyle() {
  try {
    recapStyle = readIconStyle(window.localStorage);
  } catch {
    recapStyle = iconStyle();
  }
}
