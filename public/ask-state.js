/** Page elements, selected place and formatting shared by the Ask modules. */
import { paintWeather } from "./ask-views.js";
import { initialWeatherPlace } from "./local-weather-location.js";

export const $ = (id) => document.getElementById(id);

export const form = $("ask-form");

export const input = $("ask-input");

export const askButton = $("ask-submit");

export const mic = $("ask-mic");

export const micStatus = $("ask-mic-status");

export const read = $("ask-read");

export const leadControl = $("ask-lead");

export const refine = $("ask-refine");

export const refineSheet = $("ask-refine-sheet");

export const evidenceSheet = $("ask-evidence-sheet");

export const evidenceBody = $("ask-evidence-content");

export const status = $("ask-status");

export const resultSection = $("ask-result");

export const answer = $("ask-answer");

export const body = $("ask-answer-content");

export const savedPlace = initialWeatherPlace();

const n = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

export const makeLocalDate = () =>
  new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: shared.location?.timezone });

export const leadWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

export const allowModel = $("ask-allow-model");

export const voiceStart = $("ask-voice-start"),
  voiceStatus = $("ask-voice-live"),
  desk = $("voice-desk");

export const toolsSheet = $("ask-plus-sheet");

export const recentTurns = [];

export const closeTools = () => {
  if (toolsSheet.open) toolsSheet.close();
};

export function updateComposer() {
  const typed = Boolean(input.value.trim());
  askButton.hidden = !typed;
  voiceStart.classList.toggle("voice-standby", typed && desk.dataset.state !== "listening");
}

export const sourceStudio = $("ask-source-studio");

export function weatherStage(meta) {
  paintWeather($("voice-scenery"), $("ask-answer-weather"), meta);
}

export function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

export function showStatus(message, error = false) {
  status.textContent = message;
  status.dataset.error = String(error);
}

export function validTime(value) {
  const t = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(t) ? shared.localDate.format(t) : "Date not supplied";
}

export function format(value, unit = "") {
  return Number.isFinite(value) ? n.format(value) + (unit ? " " + unit : "") : "—";
}

export function withPct(fraction) {
  return Number.isFinite(fraction) ? n.format(fraction * 100) + "%" : "—";
}

export function chips(target, labels, className) {
  if (!labels.length) return;
  const row = node("div", undefined, className);
  row.append(...labels.map((label) => node("span", label)));
  target.append(row);
}

export function clearScene() {
  shared.resize?.disconnect();
  shared.resize = undefined;
  shared.chartResize?.disconnect();
  shared.chartResize = undefined;
  shared.scene?.destroy();
  shared.scene = undefined;
}

const utc = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });

const calendar = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", dateStyle: "medium" });

export function utcTime(value) {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? utc.format(at) + " UTC" : "Time not supplied";
}

export function calendarDay(value) {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + "T12:00:00Z") : NaN;
  return Number.isFinite(at) ? calendar.format(at) : "Date not supplied";
}

export function sourceType(kind) {
  if (kind === "station" || kind === "measured" || kind === "observation") return "Measured observations";
  if (kind === "reanalysis" || kind === "modeled" || kind === "model") return "Model estimate";
  if (kind === "forecast" || kind === "archived-forecast") return "Published forecast — not observed";
  return "Source readings";
}

/** Values that more than one module assigns. */
export const shared = {
  location: savedPlace,
  localDate: undefined,
  request: undefined,
  scene: undefined,
  resize: undefined,
  chartResize: undefined,
  utterance: undefined,
  allowedQuestion: undefined,
  historyState: undefined,
  selectedLead: 5,
  lastTurn: undefined,
  voiceSession: false,
  voiceMuted: false,
  cancelVoiceRestart: undefined,
};
shared.localDate = makeLocalDate();
