/** City/date explorer. Network calls happen only on load or user actions; no UI polling. */
import { bindEnvironment } from "./environment.js";
import { bindPersonalWeather } from "./personal-weather.js";
import { bindRecords, refreshRecords } from "./records.js";
import { bindSky } from "./sky.js";
import { choosePlace, load, localLocation, nearby, picker, resetLongLead, setDateLimits, updatePlanLink } from "./weather-load.js";
import { bindPanels, destinations } from "./weather-panels.js";
import { render } from "./weather-render.js";
import { bindPlayback, stopPlayback } from "./weather-scene.js";
import {
  $,
  cell,
  content,
  dayISO,
  dayInput,
  get,
  loadRecapStyle,
  past,
  point,
  savedPlace,
  shift,
  state,
  webcamSelection,
} from "./weather-state.js";
import { bindWebcams, loadWebcams } from "./webcams.js";

loadRecapStyle();

$("location-options").addEventListener("click", () => picker.open());

updatePlanLink();

$("search").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = $("place").value.trim();
  if (name.length < 2) return;
  state.searchRequest?.abort();
  const req = new AbortController();
  state.searchRequest = req;
  const matches = $("matches"),
    status = $("search-status");
  matches.hidden = true;
  status.hidden = false;
  status.textContent = "Looking up cities…";
  try {
    const places = await get("searchPlaces", { name }, req.signal);
    matches.replaceChildren();
    for (const next of places) {
      const b = cell("button", next.name + " · " + next.region);
      b.type = "button";
      b.addEventListener("click", () => {
        localLocation.cancel();
        choosePlace(next);
      });
      matches.append(b);
    }
    status.textContent = places.length ? places.length + " locations found." : "No matching city. Try a nearby city.";
    matches.hidden = !places.length;
    if (places.length) matches.firstElementChild.focus();
  } catch (error) {
    if (!req.signal.aborted) status.textContent = error.message;
  }
});

document.addEventListener("click", (event) => {
  if (!$("search").contains(event.target)) $("matches").hidden = true;
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("matches").hidden) {
    $("matches").hidden = true;
    $("place").focus();
  }
});

dayInput.addEventListener("change", () => {
  load();
  loadWebcams(webcamSelection());
});

$("metric").addEventListener("change", () => load());

$("refresh").addEventListener("click", () => {
  load(false);
  loadWebcams(webcamSelection());
});

$("view").addEventListener("change", () => {
  stopPlayback();
  point.value = "0";
  resetLongLead();
  if (!state.place) return;
  if ($("view").value === "changes" && !past()) {
    dayInput.value = shift(dayISO(new Date(), state.place?.timezone), -7);
    load();
    loadWebcams(webcamSelection());
    return;
  }
  if (["run", "saved"].includes($("view").value) || state.data?.runAt || state.data?.captures) load(false);
  else render(true);
});

$("run-date").addEventListener("change", () => {
  if ($("run-date").value && $("run-date").checkValidity()) load(false);
});

$("run-hour").addEventListener("change", () => load(false));

$("capture").addEventListener("change", () => {
  state.captureId = $("capture").value;
  load(false);
});

$("lead").addEventListener("change", () => render(true));

$("units").addEventListener("change", () => render(false));

point.addEventListener("input", () => {
  stopPlayback();
  if ($("view").value === "changes") state.archiveHour = Number($("hour").value);
  render(false);
});

let width = 0;

new ResizeObserver(([entry]) => {
  if (entry && Math.abs(entry.contentRect.width - width) > 1) {
    width = entry.contentRect.width;
    if (!content.hidden) render(false);
  }
}).observe($("chart"));
bindPlayback();

document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopPlayback();
});
bindPanels();

bindSky(webcamSelection, () => state.localArchive);

bindPersonalWeather(() => ({ ...webcamSelection(), units: $("units").value }));

const openLogDraft = new URLSearchParams(window.location.search).get("homeAction") === "journal";

if (openLogDraft) destinations.find((tab) => tab.dataset.workspace === "personal-weather-pane")?.click();

bindEnvironment(() => ({ ...webcamSelection(), recorded: $("view").value === "saved" }));

bindRecords(() => ({ ...webcamSelection(), recorded: $("view").value === "saved", archiveAvailable: state.localArchive }));

$("place").value = state.place?.name ?? "";

if (savedPlace) void nearby(state.place);

setDateLimits();
const requestedDay = new URLSearchParams(window.location.search).get("date");
if (requestedDay && /^\d{4}-\d{2}-\d{2}$/.test(requestedDay)) {
  const original = dayInput.value;
  dayInput.value = requestedDay;
  if (!dayInput.value || !dayInput.checkValidity()) dayInput.value = original;
} else if (new URLSearchParams(window.location.search).get("past") === "1") {
  dayInput.value = shift(dayISO(new Date(), state.place?.timezone), -1);
}

load();

if (openLogDraft) {
  const actions = $("personal-weather-actions");
  const observer = new MutationObserver(() => {
    if (actions.hidden) return;
    observer.disconnect();
    if ($("personal-weather-pane").open) $("personal-observation").click();
  });
  observer.observe(actions, { attributes: true, attributeFilter: ["hidden"] });
  setTimeout(() => observer.disconnect(), 15_000);
}

fetch("./getServiceStatus")
  .then((r) => (r.ok ? r.json() : null))
  .then((status) => {
    if (!status?.localArchive) return;
    state.localArchive = true;
    refreshRecords();
    bindWebcams(webcamSelection);
    $("webcam-analyze-link").addEventListener("click", (event) => {
      if (!state.place) return;
      const { latitude, longitude, name } = webcamSelection();
      const link = event.currentTarget;
      link.href = "./webcam-analysis.html?" + new URLSearchParams({ latitude, longitude, place: name });
    });
    $("webcam-destination").hidden = false;
    $("webcam-pane").hidden = state.openWorkspace !== "webcam-pane";
    $("view").disabled = false;
    $("view").options[3].hidden = false;
    $("view").options[3].disabled = false;
  })
  .catch(() => {
    /* Optional local archive discovery failed; live data is independent. */
  });
