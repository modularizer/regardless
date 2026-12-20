import { setupAppearance } from "./appearance.js";
import { bindAgentBoard } from "./ask-board.js";
import { bindHistoryFilters } from "./ask-history-filters.js";
import { fetchData, leadPattern } from "./ask-parse.js";
import { askNearby, bindPlace, personalHome, weatherLanding } from "./ask-place.js";
import { bindAskPush } from "./ask-push.js";
import { bindQueryHelp } from "./ask-query-help.js";
import { bindReadAloud, clearRead } from "./ask-speech.js";
import {
  $,
  allowModel,
  clearScene,
  closeTools,
  form,
  input,
  leadControl,
  makeLocalDate,
  node,
  refine,
  refineSheet,
  savedPlace,
  shared,
  sourceStudio,
  toolsSheet,
  updateComposer,
  weatherStage,
} from "./ask-state.js";
import { pendingReview, showRefinements, submit, syncRefinements } from "./ask-submit.js";
import { bindSuggestions, closeSuggestions, updateSuggestions, updateTokens } from "./ask-suggestions.js";
import { enableLocalMic } from "./ask-voice.js";
import { validWeatherPlace } from "./local-weather-location.js";
import { profileFetch } from "./household.js";

const embedded = window.parent !== window && new URLSearchParams(location.search).get("embed") === "home";
if (embedded) document.body.classList.add("ask-embedded");

$("ask-plus").addEventListener("click", () => toolsSheet.showModal());

for (const id of ["ask-refine", "ask-query-help", "ask-board-open", "ask-recent-toggle", "appearance-open"]) {
  $(id).addEventListener("click", closeTools, { capture: true });
}

if (sourceStudio && shared.location)
  sourceStudio.href =
    "./source-studio.html?" +
    new URLSearchParams({
      latitude: shared.location.latitude,
      longitude: shared.location.longitude,
      place: shared.location.name,
      timezone: shared.location.timezone,
    });

weatherStage(null);

$("ask-recent-toggle").addEventListener("click", () => {
  const list = $("ask-recent");
  list.hidden = !list.hidden;
  if (!list.hidden) list.scrollIntoView({ block: "nearest" });
  $("ask-recent-toggle").setAttribute("aria-expanded", String(!list.hidden));
});

$("ask-place").textContent = shared.location?.name ?? "Choose location";

for (let lead = 1; lead <= 7; lead++) {
  const option = node("label", undefined, "ask-lead-chip");
  const radio = node("input");
  radio.type = "radio";
  radio.name = "ask-lead-days";
  radio.value = String(lead);
  radio.checked = lead === shared.selectedLead;
  radio.addEventListener("change", () => {
    if (!radio.checked) return;
    shared.selectedLead = lead;
    if (leadPattern.test(input.value)) input.value = input.value.replace(leadPattern, lead + (lead === 1 ? " day ahead" : " days ahead"));
    syncRefinements();
  });
  option.append(radio, node("span", lead + (lead === 1 ? " day" : " days")));
  leadControl.append(option);
}

for (const button of document.querySelectorAll("[data-close-sheet]")) {
  button.addEventListener("click", () => button.closest("dialog").close());
}

refine.addEventListener("click", showRefinements);

$("ask-refine-done").addEventListener("click", () => refineSheet.close());
bindReadAloud();
bindHistoryFilters();

form.noValidate = true;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!input.value.trim()) {
    input.reportValidity();
    return;
  }
  closeSuggestions();
  syncRefinements();
  void submit(input.value.trim());
});

for (const button of document.querySelectorAll("[data-question]")) {
  button.addEventListener("click", () => {
    closeTools();
    input.value = button.dataset.question;
    updateComposer();
    updateTokens();
    form.requestSubmit();
  });
}

input.addEventListener("input", () => {
  updateComposer();
  syncRefinements();
  updateTokens();
  updateSuggestions();
});

allowModel.addEventListener("change", () => {
  shared.allowedQuestion = allowModel.checked ? input.value.trim() : undefined;
  syncRefinements();
});

const initial = new URLSearchParams(window.location.search).get("q");

if (initial) input.value = initial.slice(0, 240);

updateComposer();

syncRefinements();
if (!embedded) bindPlace();

if (!embedded) void weatherLanding.load();

if (!embedded && savedPlace) void askNearby(shared.location);
else if (!embedded) $("ask-near-me").hidden = false;

const liveBoard = embedded
  ? null
  : bindAgentBoard({
      fetchData,
      onHomeChange: () => void personalHome.refresh(),
      onDisplay: (snapshot) => {
        if (pendingReview) return;
        $("ask-result").hidden = true;
        $("ask-turn-label").hidden = true;
        shared.request?.abort();
        clearRead();
        const visual = snapshot.display?.blocks.find((block) => block.type === "weather");
        weatherStage(visual ? { condition: visual.condition, isDay: visual.isDay } : null);
        document.querySelector(".ask-page").dataset.turn = "ready";
      },
      onDisconnect: () => {},
    });

window.addEventListener("pagehide", () => {
  shared.request?.abort();
  clearRead();
  clearScene();
  weatherLanding.close();
});

if (!embedded) {
  bindAskPush();
  void enableLocalMic();
}

const launchQuestion = new URLSearchParams(window.location.search).get("ask");

const builtInForecastQuestions = new Set([
  "What is happening now and what did forecasts say for this hour?",
  "How have forecasts for the next seven days evolved?",
  "How do forecast sources differ this week?",
  "Show forecast change notifications",
  "Show the blended forecast and its confidence",
]);

if (builtInForecastQuestions.has(launchQuestion)) void submit(launchQuestion);

const forecastInbox = $("ask-forecast-notice");

if (forecastInbox && !embedded) {
  void profileFetch("./forecastChangeNotices")
    .then(async (response) => {
      if (!response.ok) return;
      const { notices } = await response.json();
      if (Array.isArray(notices) && notices.length) {
        forecastInbox.hidden = false;
        forecastInbox.textContent = notices.length + " forecast " + (notices.length === 1 ? "notice" : "notices");
      }
    })
    .catch(() => {});
}
bindQueryHelp();
bindSuggestions();

if (!embedded) setupAppearance({ onChange: (theme) => liveBoard?.setTheme(theme) });

if (embedded) {
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== parent) return;
    if (event.data?.type === "regardless-home-dismiss") {
      shared.request?.abort();
      clearRead();
      return;
    }
    if (event.data?.type !== "regardless-home-question" || typeof event.data.question !== "string") return;
    const next = validWeatherPlace(event.data.place);
    if (next) {
      const previous = shared.location;
      if (!previous || previous.latitude !== next.latitude || previous.longitude !== next.longitude || previous.timezone !== next.timezone) {
        shared.request?.abort();
        shared.lastTurn = null;
        shared.historyState = null;
      }
      shared.location = next;
      shared.localDate = makeLocalDate();
    }
    input.value = event.data.question.trim().slice(0, 240);
    updateComposer();
    syncRefinements();
    updateTokens();
    if (input.value) void submit(input.value);
  });
  parent.postMessage({ type: "regardless-home-ready" }, location.origin);
}

updateTokens();
