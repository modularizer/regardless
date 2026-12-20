/** Load a forecast day and optional longer leads for the selected place. */
import { refreshEnvironment } from "./environment.js";
import { bindWeatherLocation, makeNearbySources, rememberWeatherPlace } from "./local-weather-location.js";
import { createLocationPicker } from "./location-picker.js";
import { refreshPersonalWeather, setPersonalWeatherHour } from "./personal-weather-entries.js";
import { refreshRecords } from "./records.js";
import { refreshSky } from "./sky.js";
import { updateSelectionLabels } from "./weather-panels.js";
import { render } from "./weather-render.js";
import { stopPlayback } from "./weather-scene.js";
import {
  $,
  colors,
  content,
  dayISO,
  dayInput,
  fullDate,
  get,
  past,
  point,
  providerColors,
  savedPlace,
  shift,
  state,
  webcamSelection,
} from "./weather-state.js";
import { loadWebcams } from "./webcams.js";

export function choosePlace(next, sources) {
  rememberWeatherPlace(next);
  $("explorer-location-status").textContent = "";
  state.place = next;
  state.hidden = new Set();
  $("place").value = next.name;
  if ($("view-settings").open) $("view-settings").close();
  $("matches").hidden = true;
  $("search-status").hidden = true;
  updatePlanLink();
  setDateLimits();
  load();
  loadWebcams(webcamSelection());
  void nearby(next, sources);
}

export function updatePlanLink() {
  const ask = $("ask-weather");
  if (!state.place) {
    if (ask) ask.href = "./ask.html";
    $("plan-region").href = "./watch.html";
    return;
  }
  if (ask)
    ask.href =
      "./ask.html?" +
      new URLSearchParams({
        latitude: state.place.latitude,
        longitude: state.place.longitude,
        timezone: state.place.timezone,
        name: state.place.name,
      });
  $("plan-region").href =
    "./watch.html?" + new URLSearchParams({ latitude: state.place.latitude, longitude: state.place.longitude, name: state.place.name });
}

export const picker = createLocationPicker({
  onSelect: (next) => {
    localLocation.cancel();
    choosePlace(next);
  },
  getLocation: () => state.place,
});

export function setDateLimits() {
  const today = dayISO(new Date(), state.place?.timezone);
  dayInput.max = shift(today, 6);
  if (!dayInput.value || dayInput.value > dayInput.max) dayInput.value = today;
}

export async function load(reset = true) {
  if (!state.place) {
    $("status").hidden = false;
    $("status").textContent = "Choose a location to see its weather.";
    return;
  }
  if (!dayInput.value || !dayInput.checkValidity()) return;
  if (reset) setPersonalWeatherHour(undefined);
  refreshPersonalWeather();
  void refreshSky();
  stopPlayback();
  state.forecastRequest?.abort();
  resetLongLead();
  const req = new AbortController();
  state.forecastRequest = req;
  if (reset) {
    point.value = "0";
    state.archiveHour = undefined;
    state.captureId = undefined;
    if (!past() && !["day", "saved"].includes($("view").value)) $("view").value = "day";
    if (dayInput.value < "2024-03-14" && $("view").value === "run") $("view").value = "day";
    $("run-date").min = [shift(dayInput.value, -7), "2024-03-14"].sort().at(-1);
    $("run-date").max = shift(dayInput.value, 1);
    $("run-date").value = [shift(dayInput.value, -1), $("run-date").min].sort().at(-1);
  }
  const today = dayISO(new Date(), state.place.timezone);
  const shortDate = new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(today.slice(0, 4) === dayInput.value.slice(0, 4) ? {} : { year: "numeric" }),
  }).format(new Date(dayInput.value + "T12:00:00Z"));
  $("day-title").textContent =
    dayInput.value === today
      ? "Today"
      : dayInput.value === shift(today, -1)
        ? "Yesterday"
        : dayInput.value === shift(today, 1)
          ? "Tomorrow"
          : shortDate;
  $("workspace-date").textContent = $("day-title").textContent + " ⌄";
  $("workspace-place").textContent = state.place.name + " ⌄";
  $("sky-summary").disabled = false;
  $("day-title").parentElement.setAttribute("aria-label", "Change date: " + fullDate(dayInput.value));
  const region = state.place.region
    .split(",")
    .map((x) => x.trim())
    .find((x) => x !== state.place.name);
  $("selected-place").textContent = [state.place.name, region].filter(Boolean).join(", ");
  updateSelectionLabels();
  $("zone").textContent = state.place.timezone.replaceAll("_", " ");
  $("status").hidden = false;
  $("status").textContent = "Loading weather data…";
  content.hidden = true;
  $("refresh").disabled = true;
  try {
    const params = {
      latitude: state.place.latitude,
      longitude: state.place.longitude,
      timezone: state.place.timezone,
      date: dayInput.value,
      metric: $("metric").value,
    };
    if ($("view").value === "run") params.run = $("run-date").value + "T" + $("run-hour").value + ":00";
    const saved = $("view").value === "saved";
    if (saved && state.captureId) params.capture = state.captureId;
    state.data = await get(saved ? "getSavedForecast" : "weatherDay", params, req.signal);
    if (state.forecastRequest !== req) return;
    $("status").hidden = true;
    content.hidden = false;
    $("view").disabled = false;
    $("view").options[1].disabled = false;
    $("view").options[2].disabled = !past() || dayInput.value < "2024-03-14";
    $("capture").replaceChildren(
      ...(state.data.captures ?? []).map(
        (c) =>
          new Option(
            c.at.slice(0, 16).replace("T", " ") + (c.source ? " · " + c.source : "") + (c.reused ? " · same forecast" : ""),
            c.id,
            c.id === state.data.selected,
            c.id === state.data.selected,
          ),
      ),
    );
    const options = [...new Set(state.data.series.filter((s) => s.leadDays).map((s) => s.leadDays))].sort((a, b) => a - b);
    const old = $("lead").value;
    $("lead").replaceChildren(...options.map((n) => new Option(n + " day" + (n === 1 ? "" : "s") + " ahead", n)));
    if (options.includes(Number(old))) $("lead").value = old;
    providerColors.clear();
    for (const s of state.data.series)
      if (s.kind !== "station" && s.kind !== "reanalysis" && !providerColors.has(s.id))
        providerColors.set(s.id, colors[providerColors.size % colors.length]);
    render(true);
    refreshEnvironment();
    refreshRecords();
  } catch (error) {
    if (!req.signal.aborted) $("status").textContent = error instanceof Error ? error.message : "Could not load weather.";
  } finally {
    if (state.forecastRequest === req) $("refresh").disabled = false;
  }
}

export function resetLongLead() {
  state.longRun?.abort();
  state.longRun = undefined;
  state.longKey = undefined;
  state.longSeries = [];
  $("long-status").hidden = true;
}

export async function requestLongLead(hour) {
  if (!state.place || !state.data || hour === undefined) return;
  const params = {
    latitude: state.place.latitude,
    longitude: state.place.longitude,
    timezone: state.place.timezone,
    metric: state.data.metric,
    target: new Date(hour).toISOString(),
  };
  const key = new URLSearchParams(params).toString();
  if (key === state.longKey) return;
  state.longRun?.abort();
  state.longKey = key;
  state.longSeries = [];
  const req = new AbortController();
  state.longRun = req;
  const status = $("long-status");
  status.hidden = false;
  status.textContent = "Loading earlier runs…";
  try {
    const result = await get("getExtendedLead", params, req.signal);
    if (state.longRun !== req || $("view").value !== "changes") return;
    state.longSeries = result.series;
    status.textContent = state.longSeries.length
      ? "Dashed forecasts at 8–10 days use archived global runs."
      : "No archived runs cover days 8–10 for this hour.";
    render(true);
  } catch {
    if (!req.signal.aborted) status.textContent = "Earlier runs couldn’t be loaded.";
  }
}

export const nearby = makeNearbySources($("explorer-nearby-tools"));

export const localLocation = bindWeatherLocation({
  allowAuto: !savedPlace,
  retryPromptOnOpen: true,
  useDeviceTimezone: true,
  button: $("explorer-near-me"),
  onSelect: choosePlace,
  onStatus: (message) => {
    $("explorer-location-status").textContent = message;
  },
});
