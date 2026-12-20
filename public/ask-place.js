/** The landing forecast, personal home and selected place, shown until a question is asked. */
import { mountPersonalHome } from "./ask-home.js";
import { fetchData } from "./ask-parse.js";
import { clearRead } from "./ask-speech.js";
import {
  $,
  clearScene,
  input,
  makeLocalDate,
  resultSection,
  savedPlace,
  shared,
  showStatus,
  sourceStudio,
  updateComposer,
  weatherStage,
} from "./ask-state.js";
import { pendingReview, submit } from "./ask-submit.js";
import { updateSuggestions } from "./ask-suggestions.js";
import { mountWeatherLanding } from "./ask-weather-landing.js";
import { bindWeatherLocation, makeNearbySources, rememberWeatherPlace } from "./local-weather-location.js";
import { createLocationPicker } from "./location-picker.js";

export const weatherLanding = mountWeatherLanding({
  hero: $("weather-landing-hero"),
  history: $("weather-landing-history"),
  fetchData,
  locate: () => shared.location,
  onWeather: (meta) => {
    if (!document.querySelector(".ask-page").matches('[data-turn="ready"],[data-turn="loading"]')) weatherStage(meta);
  },
});

export const personalHome = mountPersonalHome({
  root: $("personal-home"),
  dialog: $("home-layout-sheet"),
  fetchData,
  locate: () => shared.location,
  ask: (question) => void submit(question),
  prefill: (text) => {
    input.value = text;
    input.focus();
    updateComposer();
    updateSuggestions();
  },
  status: showStatus,
});

export const askNearby = makeNearbySources($("ask-nearby-tools"));

function setAskLocation(next, sources) {
  shared.request?.abort();
  clearRead();
  clearScene();
  resultSection.hidden = true;
  $("ask-turn-label").hidden = true;
  document.querySelector(".ask-page").dataset.turn = "idle";
  shared.lastTurn = null;
  shared.historyState = null;
  shared.location = next;
  shared.localDate = makeLocalDate();
  rememberWeatherPlace(next);
  $("ask-place").textContent = next.name;
  $("ask-near-me").hidden = true;
  $("ask-location-status").textContent = "";
  sourceStudio.href =
    "./source-studio.html?" +
    new URLSearchParams({ latitude: next.latitude, longitude: next.longitude, place: next.name, timezone: next.timezone });
  void askNearby(next, sources);
  personalHome.render();
  void weatherLanding.load();
}

const askPicker = createLocationPicker({
  onSelect: (next) => {
    if (pendingReview) {
      showStatus("Finish or cancel this draft before changing the place.", true);
      return;
    }
    askLocalLocation.cancel();
    setAskLocation(next);
  },
  getLocation: () => shared.location,
});

export const askLocalLocation = bindWeatherLocation({
  allowAuto: !savedPlace && window.parent === window,
  retryPromptOnOpen: true,
  useDeviceTimezone: true,
  button: $("ask-near-me"),
  onSelect: setAskLocation,
  onStatus: (message) => {
    $("ask-location-status").textContent = message;
    $("ask-near-me").hidden = !message || message.startsWith("Finding");
  },
});

export function bindPlace() {
  $("ask-bookmark").addEventListener("click", () => void personalHome.pinQuestion($("ask-turn-label").textContent));

  $("ask-home-return").addEventListener("click", () => {
    if (pendingReview) {
      showStatus("Finish or cancel this draft before returning Home.", true);
      return;
    }
    shared.request?.abort();
    clearScene();
    clearRead();
    resultSection.hidden = true;
    $("ask-turn-label").hidden = true;
    $("ask-board-result").hidden = true;
    weatherStage(null);
    showStatus("");
    document.querySelector(".ask-page").dataset.turn = "idle";
    void personalHome.refresh();
    void weatherLanding.load();
  });

  $("ask-location-change").addEventListener("click", () => askPicker.open());
}
