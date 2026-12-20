/** Suggest and complete typed filters in the question box. */
import { structuredQuery } from "./ask-parse.js";
import { $, input, node } from "./ask-state.js";
import { syncRefinements } from "./ask-submit.js";

const suggestionList = $("ask-token-suggestions");

const chipList = $("ask-detected-tokens");

const queryKeys = [
  { key: "date", name: "Date", values: ["yesterday", "2025-01-15"], valid: /^(?:yesterday|\d{4}-\d{2}-\d{2})$/i },
  {
    key: "metric",
    name: "Measurement",
    values: ["temperature", "wind", "precipitation"],
    valid: /^(?:temperature(?:_2m)?|wind(?:_speed_10m)?|precipitation)$/i,
  },
  { key: "source", name: "Source", values: ["observed", "estimate", "any"], valid: /^(?:observed|estimate|any)$/i },
  { key: "hours", name: "Hours", values: ["06..11", "12..16", "17..23"], valid: /^(?:[01]?\d|2[0-3])(?:\.\.(?:[01]?\d|2[0-3]))?$/ },
  { key: "hour", name: "Hour", values: ["07", "12", "18"], valid: /^(?:[01]?\d|2[0-3])(?:\.\.(?:[01]?\d|2[0-3]))?$/ },
  {
    key: "value",
    name: "Value",
    values: [">=5", "<=20", "!=0"],
    valid: /^(?:>=|<=|!=|=|>|<)?\s*[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d{1,3})?\s*(?:°?[cf]|km\/h|mph|mm|in)?$/i,
  },
  { key: "day", name: "Date", values: ["yesterday", "2025-01-15"], valid: /^(?:yesterday|\d{4}-\d{2}-\d{2})$/i, alias: true },
  { key: "-source", name: "Exclude source", values: ["observed", "estimate"], valid: /^(?:observed|estimate)$/i },
];

let choices = [],
  replaceToken,
  activeChoice = -1;

const measurementCanvas = node("canvas");

const measurementContext = measurementCanvas.getContext("2d");

const knownToken = /^(-?[a-z]+):(?:"([^"]*)"|(\S*))$/i;

const tokenValue = (match) => (match[2] ?? match[3]).trim();

function queryTokens(text) {
  return [...text.matchAll(/-?[a-z]+:"[^"]*"|\S+/gi)].map((match) => ({
    raw: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

function atCaret() {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  return queryTokens(input.value).find((token) => token.start <= start && token.end >= end) ?? { raw: "", start, end };
}

export function updateTokens() {
  const chips = queryTokens(input.value).flatMap((token) => {
    const parsed = knownToken.exec(token.raw);
    if (!parsed) return [];
    const def = queryKeys.find((key) => key.key === parsed[1].toLowerCase());
    if (!def || !def.valid.test(tokenValue(parsed))) return [];
    const value = tokenValue(parsed);
    const chip = node("button", def.name + ": " + value, "secondary");
    chip.type = "button";
    chip.title = "Edit " + def.name.toLowerCase() + " filter";
    chip.setAttribute("aria-label", chip.title + ": " + value);
    chip.addEventListener("click", () => {
      input.focus();
      input.setSelectionRange(token.start, token.end);
      updateSuggestions(token, true);
    });
    return [chip];
  });
  chipList.replaceChildren(...chips);
  chipList.hidden = !chips.length;
}

function valueChoices(def) {
  if (def.key !== "value") return def.values;
  const metric = /(?:^|\s)metric:(temperature(?:_2m)?|wind(?:_speed_10m)?|precipitation)(?:\s|$)/i.exec(input.value)?.[1]?.toLowerCase();
  return metric?.startsWith("temperature")
    ? [">=5C", "<=32F", "!=0C"]
    : metric?.startsWith("wind")
      ? [">=12mph", "<=20km/h", "!=0km/h"]
      : metric === "precipitation"
        ? [">=1mm", "<=0.25in", "!=0mm"]
        : def.values;
}

export function closeSuggestions() {
  choices = [];
  replaceToken = undefined;
  activeChoice = -1;
  suggestionList.hidden = true;
  suggestionList.replaceChildren();
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
}

function markChoice(index) {
  activeChoice = index;
  const nodes = [...suggestionList.children];
  nodes.forEach((option, i) => option.setAttribute("aria-selected", String(i === index)));
  if (nodes[index]) input.setAttribute("aria-activedescendant", nodes[index].id);
  else input.removeAttribute("aria-activedescendant");
}

function applyChoice(index) {
  const choice = choices[index];
  if (!choice || !replaceToken) return;
  const { start, end } = replaceToken;
  const suffix = input.value.slice(end);
  const spacer = !choice.key && !suffix ? " " : "";
  const value = input.value.slice(0, start) + choice.token + spacer + suffix;
  if (value.length > input.maxLength) return;
  input.value = value;
  input.focus();
  const caret = start + choice.token.length + spacer.length;
  input.setSelectionRange(caret, caret);
  closeSuggestions();
  syncRefinements();
  updateTokens();
  if (choice.key) updateSuggestions();
}

export function updateSuggestions(token = atCaret(), force = false) {
  if (document.activeElement !== input) return;
  const known = knownToken.exec(token.raw);
  const colon = token.raw.indexOf(":");
  const def = queryKeys.find((key) => key.key === known?.[1].toLowerCase());
  let suggestions = [];
  if (def) {
    const prefix = tokenValue(known).toLowerCase();
    const values = valueChoices(def);
    if (force || !def.valid.test(prefix)) {
      const matching = values.filter((example) => example.toLowerCase().startsWith(prefix));
      suggestions = (force || (!matching.length && def.key === "value") ? values : matching).map((example) => ({
        token: def.key + ":" + example,
        label: def.name + ": " + example,
      }));
    }
  } else if (colon < 0 && (token.raw.length >= 2 || structuredQuery(input.value))) {
    const prefix = token.raw.toLowerCase();
    suggestions = queryKeys
      .filter((key) => (!key.alias || prefix) && key.key.startsWith(prefix))
      .map((key) => ({ token: key.key + ":", label: key.name + " · " + key.key + ":", key: true }));
  }
  if (!suggestions.length) {
    closeSuggestions();
    return;
  }
  choices = suggestions;
  replaceToken = token;
  suggestionList.replaceChildren(
    ...suggestions.map((option, index) => {
      const row = node("li", option.label);
      row.id = "ask-token-option-" + index;
      row.setAttribute("role", "option");
      row.addEventListener("pointerdown", (event) => event.preventDefault());
      row.addEventListener("click", () => applyChoice(index));
      return row;
    }),
  );
  suggestionList.hidden = false;
  input.setAttribute("aria-expanded", "true");
  if (measurementContext) {
    const style = getComputedStyle(input);
    measurementContext.font = style.font;
    const before = input.value.slice(0, token.start);
    const offset = measurementContext.measureText(before).width + parseFloat(style.paddingLeft) - input.scrollLeft;
    suggestionList.style.left = Math.max(0, Math.min(input.clientWidth - suggestionList.offsetWidth, offset)) + "px";
  }
  markChoice(-1);
}

export function bindSuggestions() {
  input.addEventListener("click", () => updateSuggestions());

  input.addEventListener("blur", closeSuggestions);

  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !suggestionList.hidden) {
      event.preventDefault();
      closeSuggestions();
      return;
    }
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      if (suggestionList.hidden) updateSuggestions();
      if (suggestionList.hidden) return;
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const next =
        activeChoice === -1 ? (direction === 1 ? 0 : choices.length - 1) : (activeChoice + direction + choices.length) % choices.length;
      markChoice(next);
      return;
    }
    if (!suggestionList.hidden && (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey))) {
      event.preventDefault();
      applyChoice(activeChoice >= 0 ? activeChoice : 0);
    }
  });
}
