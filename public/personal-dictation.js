/** Dictate a log entry and review the draft before it fills any field. */
import { profileFetch } from "./household.js";
import { outfitInput, paintOutfit } from "./personal-outfit.js";
import { showLogOverview, updateQuickLog } from "./personal-weather-editor.js";
import { comfortLabels, feedback, fields, get, node, outfitFields, shared } from "./personal-weather-state.js";

let recognition,
  dictationRequest,
  dictationChanges,
  speechCheck = 0;

const dictate = (name) => get("personal-dictate-" + name);

const speechApi = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;

export function stopDictation() {
  speechCheck++;
  const active = recognition;
  recognition = undefined;
  active?.abort();
  dictationRequest?.abort();
  dictationRequest = undefined;
  dictate("mic").disabled = !speechApi();
  dictate("stop").hidden = true;
  dictate("cloud").hidden = true;
  dictate("parse").disabled = false;
}

export function resetDictation() {
  stopDictation();
  dictate("transcript").value = "";
  dictate("status").textContent = speechApi() ? "" : "Speech recognition isn’t available here. You can type instead.";
  dictate("preview").hidden = true;
  dictationChanges = undefined;
}

function speechNotice(text) {
  dictate("status").textContent = text;
}

async function startDictation(localOnly) {
  const Recognition = speechApi();
  if (!Recognition || recognition || shared.editing !== "dictate") return;
  const current = ++speechCheck;
  const language = navigator.language || "en-US";
  const speech = new Recognition();
  if (localOnly) {
    let privateSpeech = false;
    try {
      privateSpeech =
        "processLocally" in speech &&
        typeof Recognition.available === "function" &&
        (await Recognition.available({ langs: [language], processLocally: true })) === "available";
    } catch {
      /* a missing on-device capability must not trigger cloud recognition */
    }
    if (current !== speechCheck || shared.editing !== "dictate") return;
    if (!privateSpeech) {
      dictate("cloud").hidden = false;
      dictate("continue").focus();
      return;
    }
    speech.processLocally = true;
  }
  dictate("cloud").hidden = true;
  speech.lang = language;
  speech.continuous = false;
  speech.interimResults = false;
  let heard = false;
  recognition = speech;
  speechNotice("Listening…");
  dictate("mic").disabled = true;
  dictate("stop").hidden = false;
  speech.onresult = (event) => {
    if (recognition !== speech) return;
    const words = [...event.results]
      .filter((result) => result.isFinal)
      .map((result) => result[0]?.transcript)
      .filter(Boolean)
      .join(" ")
      .trim();
    if (!words) return;
    const transcript = dictate("transcript");
    transcript.value = [transcript.value.trim(), words].filter(Boolean).join(" ").slice(0, transcript.maxLength);
    transcript.dispatchEvent(new Event("input", { bubbles: true }));
    heard = true;
    speechNotice("Transcript ready. Check the words, then review the draft.");
  };
  speech.onerror = (event) => {
    if (recognition !== speech) return;
    heard = true;
    speechNotice(
      event.error === "not-allowed"
        ? "Microphone permission was denied. You can type instead."
        : "Speech wasn’t captured. Try again or type below.",
    );
  };
  speech.onend = () => {
    if (recognition !== speech) return;
    recognition = undefined;
    dictate("mic").disabled = false;
    dictate("stop").hidden = true;
    if (!heard) speechNotice("No words captured. You can try again or type below.");
  };
  try {
    speech.start();
  } catch {
    speech.onend();
    speechNotice("The microphone couldn’t start. You can type instead.");
  }
}

function extractDraft(draft) {
  if (!draft || typeof draft !== "object") return [];
  const changes = [];
  for (const [key, label] of [["notes", "Note"], ["activity", "Activity"], ...outfitFields.map(([, label, key]) => [key, label])]) {
    const input = outfitInput(key);
    const value = draft[key];
    if (typeof value === "string" && value.trim() && input) {
      const text = value.trim().slice(0, input.maxLength > 0 ? input.maxLength : 2000);
      changes.push({ input, label, text });
    }
  }
  if (comfortLabels.has(draft.comfort))
    changes.push({ input: outfitInput("comfort"), label: "Comfort", text: draft.comfort, display: comfortLabels.get(draft.comfort) });
  for (const [key, label, metric, us, , fromMetric] of fields) {
    const input = outfitInput(key),
      value = draft.measurements?.[key];
    if (!input || !Number.isFinite(value)) continue;
    const shown = shared.context.units === "us" ? fromMetric(value) : value;
    if (!Number.isFinite(shown)) continue;
    const text = String(Number(shown.toFixed(3)));
    changes.push({ input, label, text, display: text + " " + (shared.context.units === "us" ? us : metric), measurement: true });
  }
  return changes;
}

async function reviewDictation() {
  const question = dictate("transcript").value.trim();
  if (!question || shared.editing !== "dictate") {
    speechNotice("Say or type your observation first.");
    return;
  }
  dictationRequest?.abort();
  const active = new AbortController();
  dictationRequest = active;
  dictate("preview").hidden = true;
  dictationChanges = undefined;
  dictate("parse").disabled = true;
  speechNotice("Preparing a draft…");
  try {
    const response = await profileFetch("./draftObservation", {
      method: "POST",
      signal: active.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-Regardless-Local": "1" },
      body: JSON.stringify({ question }),
    });
    const data = await response.json().catch(() => null);
    if (dictationRequest !== active || shared.editing !== "dictate") return;
    if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "Couldn’t draft this observation.");
    const changes = extractDraft(data?.draft);
    if (!changes.length) {
      speechNotice("No weather details found. Try a clearer description or add a note.");
      return;
    }
    dictationChanges = changes;
    const values = changes.map(({ input, label, text, display }) => {
      const item = node("li", `${label}: ${display ?? text}`);
      if (input.value.trim() && input.value !== text) item.append(node("small", "Replaces: " + input.value));
      return item;
    });
    dictate("values").replaceChildren(...values);
    dictate("preview").hidden = false;
    speechNotice(typeof data.notice === "string" ? data.notice : "Review the draft, then add it to the entry.");
    dictate("apply").focus();
  } catch (error) {
    if (dictationRequest === active && !active.signal.aborted) speechNotice(error.message || "Couldn’t draft this observation.");
  } finally {
    if (dictationRequest === active) {
      dictationRequest = undefined;
      dictate("parse").disabled = false;
    }
  }
}

export function bindDictation() {
  dictate("mic").addEventListener("click", () => void startDictation(true));
  dictate("continue").addEventListener("click", () => void startDictation(false));
  dictate("stop").addEventListener("click", () => recognition?.stop());
  dictate("transcript").addEventListener("input", () => {
    dictationRequest?.abort();
    dictationRequest = undefined;
    dictationChanges = undefined;
    dictate("parse").disabled = false;
    dictate("preview").hidden = true;
  });
  dictate("parse").addEventListener("click", () => void reviewDictation());
  dictate("apply").addEventListener("click", () => {
    if (!dictationChanges || shared.editing !== "dictate" || shared.kind !== "observation") return;
    for (const { input, text, measurement } of dictationChanges) {
      input.value = text;
      if (measurement) {
        input.parentElement.hidden = false;
        get("personal-measurement-picks").querySelector(`[aria-controls="${input.id}"]`)?.setAttribute("aria-pressed", "true");
      }
    }
    dictate("preview").hidden = true;
    dictationChanges = undefined;
    updateQuickLog();
    paintOutfit();
    showLogOverview();
    feedback().textContent = "Draft added. Check the entry before saving.";
  });
}
