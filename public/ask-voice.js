/** Hands-free questions with on-device speech recognition. */
import { clearRead, localVoice, sayAnswer, voiceState } from "./ask-speech.js";
import { $, desk, input, mic, micStatus, shared, updateComposer, voiceStart, voiceStatus } from "./ask-state.js";
import { pendingReview, submit, syncRefinements } from "./ask-submit.js";
import { updateTokens } from "./ask-suggestions.js";
import { sessionIntent } from "./ask-voice-review.js";

let voiceListen,
  voiceLocal = false,
  voiceCloudSession = false,
  voiceQuietRetries = 0;

export function voiceAnswer(text, requiresReview) {
  const ready = () => {
    if (!shared.voiceSession || document.hidden) return;
    voiceState(
      "idle",
      requiresReview
        ? "Review the details on screen."
        : pendingReview
          ? "Say save, cancel, repeat, or a correction."
          : "Ask a follow-up when you’re ready.",
    );
    if ((voiceLocal || voiceCloudSession) && !requiresReview) {
      const timer = setTimeout(() => {
        if (shared.voiceSession && !document.hidden && !shared.request && desk.dataset.state === "idle") voiceListen?.(true);
      }, 700);
      shared.cancelVoiceRestart = () => clearTimeout(timer);
    }
  };
  if (text && !shared.voiceMuted && localVoice()) {
    voiceState("speaking", "Answering aloud · tap to interrupt");
    sayAnswer(text, ready);
  } else ready();
}

export async function enableLocalMic() {
  const Speech = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!Speech) {
    voiceState("idle", "Voice input isn’t available in this browser. You can still type.");
    return;
  }
  const language = "en-US",
    consent = $("ask-speech-sheet");
  if (typeof Speech.available === "function" && "processLocally" in Speech.prototype) {
    try {
      voiceLocal = (await Speech.available({ langs: [language], processLocally: true })) === "available";
    } catch {
      // Treat an unsupported query as no on-device speech.
    }
  }
  let listening,
    consentMode = false,
    generation = 0;
  const micLabel = voiceLocal ? "Dictate on this device" : "Dictate with browser speech";
  voiceStart.hidden = false;
  mic.setAttribute("aria-label", micLabel);
  if (!voiceLocal) voiceStart.setAttribute("aria-haspopup", "dialog");
  function stop() {
    generation++;
    const prev = listening;
    listening = undefined;
    prev?.abort();
    mic.setAttribute("aria-pressed", "false");
  }
  function end() {
    shared.cancelVoiceRestart?.();
    stop();
    clearRead();
    shared.voiceSession = false;
    voiceCloudSession = false;
    voiceQuietRetries = 0;
    $("ask-voice-end").hidden = true;
    $("ask-voice-mute").hidden = true;
    voiceState("idle", "Voice ended. You can still type.");
  }
  function begin(conversation) {
    if (listening) return;
    const thisRun = ++generation;
    try {
      const r = new Speech();
      if (voiceLocal) {
        r.processLocally = true;
        if (r.processLocally !== true) throw new Error("Local speech unavailable");
      }
      listening = r;
      r.lang = language;
      r.continuous = false;
      r.interimResults = true;
      r.maxAlternatives = 1;
      let final = "",
        failure;
      r.onresult = (event) => {
        if (generation !== thisRun) return;
        const entry = event.results[event.resultIndex],
          said = entry?.[0]?.transcript?.trim();
        if (!said) return;
        if (entry.isFinal !== false) final = (final + " " + said).trim().slice(0, 1200);
        if (conversation) voiceStatus.textContent = final || said;
      };
      r.onerror = (event) => {
        failure = event.error ?? "unknown";
      };
      r.onend = () => {
        if (generation !== thisRun) return;
        listening = undefined;
        mic.setAttribute("aria-pressed", "false");
        mic.setAttribute("aria-label", micLabel);
        if (final) {
          if (conversation && shared.voiceSession) {
            voiceQuietRetries = 0;
            const command = sessionIntent(final);
            if (command === "end") {
              end();
              return;
            }
            if (command === "pause") {
              voiceState("idle", "Microphone paused.");
              return;
            }
            void submit(final);
            return;
          }
          input.value = final;
          updateComposer();
          syncRefinements();
          updateTokens();
          micStatus.textContent = "Review your question, then press Ask.";
          return;
        }
        if (conversation) {
          if ((!failure || failure === "no-speech") && voiceQuietRetries++ < 2) {
            voiceAnswer("", false);
            return;
          }
          voiceState(
            "idle",
            failure && failure !== "no-speech" ? "Speech didn’t come through. Tap to retry." : "Microphone paused after silence.",
          );
        } else micStatus.textContent = failure ? "Speech didn’t come through. Try again or type." : "No words captured. Try again or type.";
      };
      r.start();
      if (conversation) voiceState("listening", voiceLocal ? "Listening on this device…" : "Listening with browser speech…");
      else {
        micStatus.textContent = voiceLocal ? "Listening on this device…" : "Listening with browser speech…";
        mic.setAttribute("aria-pressed", "true");
        mic.setAttribute("aria-label", "Stop dictating");
      }
    } catch {
      listening = undefined;
      conversation
        ? voiceState("idle", "Couldn’t start the microphone. You can still type.")
        : (micStatus.textContent = "Couldn’t start dictation.");
    }
  }
  voiceListen = (isConversation) => {
    shared.cancelVoiceRestart?.();
    if (voiceLocal || (isConversation && voiceCloudSession)) begin(isConversation);
    else {
      consentMode = isConversation;
      if (!consent.open) consent.showModal();
    }
  };
  voiceStart.addEventListener("click", () => {
    shared.cancelVoiceRestart?.();
    if (desk.dataset.state === "listening") {
      stop();
      voiceState("idle", "Microphone paused.");
      return;
    }
    if (desk.dataset.state === "speaking") clearRead();
    if (!shared.voiceSession && voiceLocal) {
      shared.voiceSession = true;
      $("ask-voice-end").hidden = false;
      $("ask-voice-mute").hidden = false;
    }
    voiceQuietRetries = 0;
    voiceListen(true);
  });
  mic.addEventListener("click", () => {
    if (listening) {
      listening.stop();
      return;
    }
    voiceListen(false);
  });
  $("ask-speech-go").addEventListener("click", () => {
    if (!consent.open || voiceLocal) return;
    consent.close();
    if (consentMode) {
      shared.voiceSession = true;
      voiceCloudSession = true;
      voiceQuietRetries = 0;
      $("ask-voice-end").hidden = false;
      $("ask-voice-mute").hidden = false;
    }
    begin(consentMode);
  });
  $("ask-voice-end").addEventListener("click", end);
  $("ask-voice-mute").addEventListener("click", () => {
    shared.voiceMuted = !shared.voiceMuted;
    $("ask-voice-mute").textContent = shared.voiceMuted ? "Unmute replies" : "Mute replies";
    $("ask-voice-mute").setAttribute("aria-pressed", String(shared.voiceMuted));
    if (shared.voiceMuted && shared.utterance) {
      clearRead();
      voiceState("idle", "Replies muted. Tap to speak.");
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && shared.voiceSession) end();
  });
  window.addEventListener("pagehide", () => {
    shared.cancelVoiceRestart?.();
    stop();
  });
}
