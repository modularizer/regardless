/** Answer a question, including a reviewed change waiting for confirmation. */
import { askCalendarDate, resolveFollowup } from "./ask-context.js";
import { renderHistory } from "./ask-history-view.js";
import { renderOutfit } from "./ask-outfit-view.js";
import { detectLead, explicitTemperature, fetchData, outfitPayload, parse, structuredQuery } from "./ask-parse.js";
import { askLocalLocation } from "./ask-place.js";
import { renderSnow } from "./ask-snow-view.js";
import { clearRead, spokenAnswer, startAnswer, voiceState } from "./ask-speech.js";
import {
  $,
  allowModel,
  answer,
  askButton,
  body,
  clearScene,
  input,
  leadControl,
  node,
  recentTurns,
  refine,
  refineSheet,
  resultSection,
  shared,
  showStatus,
  status,
  updateComposer,
  weatherStage,
} from "./ask-state.js";
import { updateTokens } from "./ask-suggestions.js";
import { answerView, todayAt, viewMode } from "./ask-views.js";
import { reviewHelp, reviewIntent } from "./ask-voice-review.js";
import { voiceAnswer } from "./ask-voice.js";
import { activeProfile, listHouseholdProfiles } from "./household.js";

function rememberTurn(text, reply) {
  recentTurns.unshift({ text, reply });
  if (recentTurns.length > 5) recentTurns.pop();
  $("ask-recent").replaceChildren(
    ...recentTurns.map((item) => {
      const li = node("li");
      li.append(node("strong", item.text + " · "), node("span", item.reply));
      return li;
    }),
  );
  $("ask-recent-toggle").hidden = false;
}

export function syncRefinements() {
  const type = parse(input.value);
  const snow = type === "snow";
  $("ask-history-note").hidden = type !== "history";
  const past = type === "history";
  const draft = viewMode(input.value, todayAt(shared.location?.timezone)) === "draft";
  const structured = structuredQuery(input.value);
  refine.hidden = structured;
  if (structured) shared.allowedQuestion = undefined;
  if (shared.allowedQuestion && input.value.trim() !== shared.allowedQuestion) shared.allowedQuestion = undefined;
  allowModel.checked = shared.allowedQuestion === input.value.trim();
  $("ask-outfit-context").hidden = snow || past || draft;
  $("ask-snow-context").hidden = !snow;
  $("ask-history-context").hidden = !(past || draft);
  $("ask-refine-title").textContent = (past || draft) ? "Question planning" : snow ? "Forecast lead" : "Weather & activity";
  const days = detectLead(input.value);
  refine.querySelector("span").textContent = snow
    ? days + (days === 1 ? " day ahead" : " days ahead")
    : (past || draft)
      ? allowModel.checked
        ? "Model help on"
        : "Question planning"
      : "Weather & activity";
  for (const radio of leadControl.querySelectorAll("input")) radio.checked = Number(radio.value) === days;
}

export function showRefinements() {
  syncRefinements();
  if (!refineSheet.open) refineSheet.showModal();
}

export let pendingReview,
  reviewGeneration = 0,
  reviewBusy = false;

function clearPendingReview() {
  pendingReview = undefined;
  reviewGeneration++;
}

async function spokenPerson(raw) {
  const relation = /^my (wife|husband|partner|child|spouse)$/i.exec(raw);
  if (!relation) return raw;
  if (activeProfile() !== "self-hosted") throw new Error("Say their profile name.");
  const role = relation[1].toLowerCase();
  const roles = role === "spouse" ? ["wife", "husband", "partner"] : [role];
  const matches = (await listHouseholdProfiles()).filter((person) => roles.includes(person.relationship));
  if (matches.length !== 1) throw new Error("Say their profile name so I know who you mean.");
  return matches[0].name;
}

function previewSummary(review) {
  return typeof review.summary === "function" ? review.summary() : review.summary;
}

async function finishReviewTurn(text) {
  const draft = pendingReview;
  if (!draft || reviewBusy) return;
  if (Date.now() - draft.createdAt > 10 * 60_000) {
    await draft.actions.cancel();
    clearPendingReview();
    showStatus("That draft expired. Tell me what to record again.");
    if (shared.voiceSession) voiceAnswer(status.textContent, false);
    return;
  }
  reviewBusy = true;
  askButton.disabled = true;
  shared.cancelVoiceRestart?.();
  clearRead();
  if (input.value.trim() === text) {
    input.value = "";
    updateComposer();
    updateTokens();
  }
  const action = reviewIntent(text);
  try {
    const handler = draft.actions;
    const result =
      action.kind === "save"
        ? await handler.save()
        : action.kind === "cancel"
          ? await handler.cancel()
          : action.kind === "correct"
            ? await handler.correct({ person: await spokenPerson(action.person), clothing: action.clothing })
            : action.kind === "time" && handler.setTime
              ? await handler.setTime(action.time)
              : action.kind === "repeat"
                ? { ok: true, message: previewSummary(handler) }
                : { ok: false, message: reviewHelp };
    if ((action.kind === "save" || action.kind === "cancel") && result.ok) clearPendingReview();
    const message = result.message ?? reviewHelp;
    showStatus(message, !result.ok);
    if (shared.voiceSession) voiceAnswer(message, false);
  } catch (error) {
    showStatus(error.message, true);
    if (shared.voiceSession) voiceAnswer(error.message + " " + reviewHelp, false);
  } finally {
    reviewBusy = false;
    askButton.disabled = false;
  }
}

export async function submit(text, filters, valuesCleared = false) {
  if (shared.location) {
    askLocalLocation?.cancel();
    $("ask-location-status").textContent = "";
  }
  if (pendingReview && !filters) {
    await finishReviewTurn(text);
    return;
  }
  const reviewKey = ++reviewGeneration;

  const original = text,
    today = todayAt(shared.location?.timezone);
  const follow = filters ? { text } : resolveFollowup(text, shared.lastTurn, today);
  text = follow.text;
  filters = filters ?? follow.filters;
  const spokenDate = askCalendarDate(text, today);
  const mode = filters ? "history" : (follow.mode ?? viewMode(text, today) ?? parse(text));
  const date = follow.date ?? spokenDate ?? today;
  if (!shared.location && !["public-weather", "saved-public-weather", "forecast-trust", "configure-trust"].includes(mode)) {
    showStatus("Choose a location first, or use your browser location.", true);
    if (shared.voiceSession) voiceState("idle", "Choose a location before asking.");
    else $("ask-location-change")?.focus();
    return;
  }
  shared.request?.abort();
  shared.request = undefined;
  askButton.disabled = false;
  clearScene();
  clearRead();
  shared.cancelVoiceRestart?.();
  $("ask-turn-label").textContent = original;
  $("ask-turn-label").hidden = false;
  resultSection.hidden = true;
  $("ask-board-result").hidden = true;
  if (!mode) {
    showStatus("Try asking about the forecast, sunset, trail reports, or say what you want to record.", true);
    if (shared.voiceSession) voiceState("idle", "Ready for another question.");
    return;
  }
  if (
    mode === "outfit" &&
    /\b(tomorrow|next (?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i.test(text) &&
    !Number.isFinite($("ask-temperature").valueAsNumber) &&
    !Number.isFinite(explicitTemperature(text))
  ) {
    showStatus("Outfit suggestions use today’s forecast by default. Enter the temperature in Fine-tune to compare a different day.", true);
    return;
  }
  if (
    mode === "snow" &&
    /\b(?:will it snow|is it going to snow|when will it snow)\b/i.test(text) &&
    !/\b(?:accurate|right|forecast reliability)\b/i.test(text)
  ) {
    showStatus("This snow question checks past forecasts. Open Forecast explorer to see what’s coming.", true);
    return;
  }
  if (mode === "outfit") {
    if (
      !Number.isFinite($("ask-temperature").valueAsNumber) &&
      !Number.isFinite(explicitTemperature(text)) &&
      /\b-?\d+(?:\.\d+)?\s*(?:°|degrees?)\b/i.test(text)
    ) {
      showStatus("Include °F or °C with that temperature, or enter it in Fine-tune.", true);
      return;
    }
    for (const id of ["ask-temperature", "ask-wind", "ask-precipitation"]) {
      const field = $(id);
      if (field.validity.valid) continue;
      showRefinements();
      field.reportValidity();
      return;
    }
  }
  const lead = mode === "snow" ? (follow.leadDays ?? detectLead(text)) : null;
  if (mode === "snow" && (!Number.isInteger(lead) || lead < 1 || lead > 7)) {
    showStatus("Weather.gov snow checks support one to seven days of lead time.", true);
    return;
  }
  const active = new AbortController();
  shared.request = active;
  askButton.disabled = true;
  const progress = {
    outfit: "Checking your outfit history…",
    snow: "Comparing archived forecasts with observed snow…",
    history: "Looking for past weather at this place…",
  };
  showStatus(progress[mode] ?? "Checking…");
  if (shared.voiceSession) voiceState("thinking", "Looking up " + original + "…");
  try {
    if (mode === "outfit") {
      const value = await fetchData("askOutfit", active.signal, outfitPayload(text));
      if (shared.request !== active) return;
      if (!["insufficient", "suggested"].includes(value.status)) throw new Error("No verified outfit result was returned.");
      renderOutfit(value);
    } else if (mode === "history") {
      const { latitude, longitude, timezone } = shared.location;
      const allowCloud = !filters && !structuredQuery(text) && shared.allowedQuestion === text;
      shared.allowedQuestion = undefined;
      syncRefinements();
      const value = await fetchData("askHistory", active.signal, {
        question: text,
        latitude,
        longitude,
        timezone,
        ...(allowCloud ? { allowCloud: true } : {}),
        ...(filters ? { filters } : {}),
      });
      if (shared.request !== active) return;
      if (!["found", "missing", "clarify"].includes(value.status)) throw new Error("No verified history result was returned.");
      renderHistory(value, text, valuesCleared);
    } else if (mode === "snow") {
      const { latitude, longitude, timezone } = shared.location;
      shared.selectedLead = lead;
      syncRefinements();
      const params = new URLSearchParams({ latitude, longitude, timezone, leadDays: lead });
      const value = await fetchData("askSnow?" + params, active.signal);
      if (shared.request !== active) return;
      if (!Object.hasOwn(value, "rate")) throw new Error("No verified snow result was returned.");
      renderSnow(value);
    } else {
      const allowDraftModel = mode === "draft" && shared.allowedQuestion === original;
      if (allowDraftModel) { shared.allowedQuestion = undefined; syncRefinements(); }
      const activeView = {
        text,
        allowDraftModel,
        date,
        location: shared.location,
        signal: active.signal,
        fetchData,
        body,
        weather: weatherStage,
        replaceAnswer: startAnswer,
        review: (actions) => {
          if (reviewKey !== reviewGeneration) return;
          pendingReview = actions ? { createdAt: Date.now(), actions } : undefined;
        },
        expandedFollowup: Boolean(follow.mode),
      };
      await answerView(mode, {
        ...activeView,
        startAnswer: (...args) => {
          if (shared.request === active) startAnswer(...args);
        },
      });
    }
    if (shared.request !== active) return;
    shared.lastTurn = {
      mode,
      text,
      date: mode === "history" ? shared.historyState?.filters?.date : date,
      ...(mode === "history" ? { filters: shared.historyState?.filters } : {}),
      ...(mode === "snow" ? { leadDays: lead } : {}),
    };
    rememberTurn(original, answer.textContent);
    if (input.value.trim() === original) {
      input.value = "";
      updateComposer();
      updateTokens();
    }
    showStatus("");
    if (shared.voiceSession) {
      const spoken = pendingReview
        ? previewSummary(pendingReview.actions)
        : (spokenAnswer ?? answer.textContent) || (mode === "draft" ? "Tell me the date and time, and what everyone wore." : "");
      voiceAnswer(spoken, !pendingReview && ["checkin", "source"].includes(mode));
    }
  } catch (error) {
    if (shared.request === active) {
      if (mode === "outfit" && /temperature|manual|current forecast/i.test(error.message)) {
        showRefinements();
      }
      showStatus(error.message, true);
      if (shared.voiceSession) voiceAnswer(error.message, false);
    }
  } finally {
    if (shared.request === active) {
      shared.request = undefined;
      askButton.disabled = false;
    }
  }
}
