/** Show an answer and read it aloud with an on-device voice. */
import {
  $,
  answer,
  body,
  clearScene,
  desk,
  evidenceBody,
  read,
  resultSection,
  shared,
  updateComposer,
  voiceStart,
  voiceStatus,
  weatherStage,
} from "./ask-state.js";

export function voiceState(state, text) {
  desk.dataset.state = state;
  voiceStatus.textContent = text ?? "";
  voiceStart.setAttribute("aria-pressed", String(state === "listening"));
  const label =
    state === "listening" ? "Pause microphone" : state === "speaking" ? "Interrupt reply" : shared.voiceSession ? "Talk again" : "Talk";
  voiceStart.querySelector("span").textContent = label;
  voiceStart.setAttribute("aria-label", label);
  updateComposer();
}

export function clearRead() {
  const previous = shared.utterance;
  shared.utterance = undefined;
  if (previous) window.speechSynthesis?.cancel();
  read.setAttribute("aria-label", "Read answer aloud");
  read.title = "Read answer aloud";
}

export let spokenAnswer;

export function startAnswer(category, title, text, speech) {
  spokenAnswer = speech;
  clearScene();
  clearRead();
  $("ask-answer-category").textContent = category;
  $("ask-answer-title").textContent = title;
  answer.textContent = text;
  body.replaceChildren();
  weatherStage(null);
  evidenceBody.replaceChildren();
  resultSection.hidden = false;
  $("ask-bookmark").hidden = !$("ask-turn-label").textContent;
  document.querySelector(".ask-page").dataset.turn = "ready";
  $("ask-board-result").hidden = true;
  refreshReadAvailability();
}

export function localVoice() {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return null;
  const candidates = window.speechSynthesis.getVoices().filter((voice) => voice.localService === true);
  return candidates.find((voice) => /^en-US$/i.test(voice.lang)) ?? candidates.find((voice) => /^en(?:-|$)/i.test(voice.lang)) ?? null;
}

function refreshReadAvailability() {
  read.hidden = resultSection.hidden || !localVoice();
}

export function sayAnswer(text, done) {
  const voice = localVoice();
  if (!voice || shared.voiceMuted) {
    done?.();
    return false;
  }
  clearRead();
  const spoken = new SpeechSynthesisUtterance(text);
  spoken.voice = voice;
  spoken.lang = voice.lang;
  shared.utterance = spoken;
  const reset = () => {
    if (shared.utterance === spoken) {
      clearRead();
      done?.();
    }
  };
  spoken.onend = reset;
  spoken.onerror = reset;
  read.setAttribute("aria-label", "Stop reading");
  read.title = "Stop reading";
  try {
    window.speechSynthesis.speak(spoken);
    return true;
  } catch {
    reset();
    return false;
  }
}

export function bindReadAloud() {
  read.addEventListener("click", () => {
    if (shared.utterance) {
      clearRead();
      return;
    }
    sayAnswer($("ask-answer-title").textContent + ". " + answer.textContent);
  });

  window.speechSynthesis?.addEventListener("voiceschanged", refreshReadAvailability);
}
