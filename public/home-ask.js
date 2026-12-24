import { askAppControlQuestion, authorizesAskAppAction, localAppCard, localAppHelp } from "./home-ask-app-actions.js";
import { createWeatherAnswerScroll } from "./home-ask-answer-scroll.js";
import { paintWeatherResearch } from "./home-weather-search.js";
import { readWeatherUnits } from "./weather-units.js";
import { recentAskTurns } from "./home-ask-context.js";
import { weatherCountFollowup } from "./home-ask-followup.js";
import { askFailureReason, runAskPlan } from "./home-ask-retry.js";
import { chartsFromWeatherEvidence, validateAskChart } from "./home-ask-chart.js";
import { askSlashCommand, mountAskSlash } from "./home-ask-slash.js";
import { agentAccessIntent, mountAgentAccess } from "./home-agent-access.js";
import { normalizeAskClarification, shouldAskClarification } from "./home-ask-clarify.js";
import { parseWeatherStatistics } from "./weather-statistics.js";
import {
  asksToAnnotateWeather,
  executeAskWorkflow,
  measuredHighComparison,
  paintResearchReply,
  requestsWeatherEvidence,
  wantsAskWorkflow,
  wantsForecastAdvice,
  wantsDomEdit,
  wantsViewportEdit,
} from "./home-ask-workflow.js";
import { webCitationLink } from "./home-ask-web.js";
import { askPromptText, cleanAskLanguage } from "./home-ask-language.js";
/** A conversational rail. Result references own snapshots or validated view descriptors, not live DOM. */
import { createAskGroqConnection } from "./home-ask-groq.js";
import { checksum } from "./home-ask-checksum.js";
import {
  anchorAskToReference,
  exactSnowStreak,
  askCapabilityGap,
  askCapabilityIssue,
  askPlotScopeIssue,
  askReferenceDate,
  exactSnowYearQuery,
  requestsPlot,
  askWording,
  automaticAskCard,
  namedAskLocation,
  groundedAskLocation,
  validateAskCard,
} from "./home-ask-intent.js";
import { bindWeatherDictation } from "./home-ask-dictation.js";
import { savedWeatherChats, weatherChatId } from "./home-ask-saved.js";
import { savedWeatherFeedback } from "./home-ask-feedback.js";
import { savedWeatherWording } from "./home-ask-wording.js";
import { appendMatchWeather, askViewLabel, askViewMessage, describeAskAction, executeAskCard } from "./home-ask-views.js";

const node = (tag, cls, text) => {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (text) item.textContent = text;
  return item;
};
function paintClaudeConversation(element,text) {
  const sources=new Map();
  const reply=text.replace(/\[([^\]\r\n]{1,140})\]\((https:\/\/[^)\s]+)\)/g,(whole,label,target)=>{
    const url=webCitationLink(target);
    if(!url) return whole;
    if(sources.size<8 && !sources.has(url)) sources.set(url,label);
    return label;
  });
  paintResearchReply(element,reply);
  if(sources.size){
    const list=node("ul","home-ask-research-sources");
    for(const [url,title] of sources){
      const item=node("li",""), link=node("a","",title);
      link.href=url;
      link.target="_blank";
      link.rel="noopener noreferrer";
      item.append(link); list.append(item);
    }
    element.append(list);
  }
}
function elapsed(ms) {
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return Math.round(ms) + " ms";
  if (ms < 60_000) return (ms / 1000).toFixed(1) + " s";
  const seconds = Math.round(ms / 1000);
  return Math.floor(seconds / 60) + "m " + seconds % 60 + "s";
}
function showTiming(message, timing) {
  if (!Number.isFinite(timing?.total) || timing.total < 0) return;
  const parts = [];
  if (Number.isFinite(timing.plan) && timing.plan >= 0 && timing.plan <= timing.total) {
    const search = timing.kind === "search";
    parts.push((search ? "Filter " : "Plan ") + elapsed(timing.plan));
    parts.push((timing.kind === "steps" ? "Steps " : search ? "Search " : "View ") + elapsed(timing.total - timing.plan));
  }
  parts.push("Total " + elapsed(timing.total));
  message.append(node("small", "home-ask-timing", parts.join(" · ")));
}
function matchPreview(raw, place) {
  if (!raw || typeof raw.value !== "string" || typeof raw.date !== "string" ||
      !/^\d{4}-\d\d-\d\d$/.test(raw.date) || !Number.isFinite(Date.parse(raw.date))) return null;
  const limit = (value,n) => cleanAskLanguage(value).slice(0,n);
  return {
    value:limit(raw.value,100), date:raw.date, source:limit(raw.source,150),
    kind:limit(raw.kind,40), note:limit(raw.note,100),
    effect:["snow","rain","wind","wave"].includes(raw.effect) ? raw.effect : "",
    place:limit(place ?? raw.place,120),
  };
}
function paintMatchPreview(message, preview) {
  message.dataset.layout = "match";
  if (preview.effect === "wave") message.dataset.weather = "wave";
  const data = node("div","home-ask-match-content");
  const date = node("time","home-ask-match-date",new Intl.DateTimeFormat(undefined,{
    weekday:"short",month:"short",day:"numeric",year:"numeric",timeZone:"UTC",
  }).format(new Date(preview.date + "T00:00Z")));
  date.dateTime = preview.date;
  data.append(node("strong","home-ask-match-value",preview.value),date);
  if (preview.place) data.append(node("span","home-ask-match-place",preview.place));
  const source = preview.kind === "Measured" && preview.source ? preview.source : [preview.kind,preview.source].filter(Boolean).join(" · ");
  if (source) data.append(node("small","home-ask-match-source",source));
  if (preview.note) data.append(node("small","home-ask-match-note",preview.note));
  message.replaceChildren(data);
  appendMatchWeather(message,preview.effect);
}
function modelIdentity(id, label, providerName) {
  if (id.startsWith("host-ollama")) {
    const name = label.replace(/ · Ollama$/, "");
    const family = name.split("/").at(-1).toLowerCase();
    const provider = /^qwen/.test(family) ? "Alibaba" : /^llama/.test(family) ? "Meta" :
      /^(gemma|gemini)/.test(family) ? "Google" : /^(mistral|mixtral|ministral)/.test(family) ? "Mistral AI" :
      /^deepseek/.test(family) ? "DeepSeek" : /^gpt-oss/.test(family) ? "OpenAI" : "Unspecified";
    return { program: "Ollama", provider, name };
  }
  if (id === "host-groq" || id === "session-groq") {
    return { program: "Groq API", provider: "OpenAI", name: "gpt-oss-20b",
      detail: id === "session-groq" ? "This tab" : "Host" };
  }
  if (id === "browser-gemini") return { program: "Gemini API", provider: "Google", name: label };
  if (id === "browser-cloudflare") return { program: "Cloudflare", provider: "Workers AI", name: label, detail: "Private Worker" };
  if (id === "browser-groq") return { program: "Groq API", provider: "Groq", name: label, detail: "This tab" };
  if (id === "host-openai") return { program: "OpenAI API", provider: "OpenAI", name: label };
  if (id.startsWith("host-codex-cli:")) return { program: "Codex CLI", provider: "OpenAI", name: label };
  if (id.startsWith("host-freepi:")) return { program: "Freepi", provider: providerName || "DeepSeek", name: label };
  if (id.startsWith("host-kilo:")) {
    return { program: "Kilo Code", provider: providerName || "Kilo Gateway", name: label };
  }
  if (id === "host-claude-code" || id.startsWith("host-claude-code:"))
    return { program: "Claude Code", provider: "Anthropic", name: id === "host-claude-code" ? "CLI default" : label };
  if (id === "browser-device") return { program: "Browser", provider: "Browser-managed", name: label };
  if (id.startsWith("browser-remote:")) {
    const match = /^(openai|meta-llama|qwen|google|deepseek-ai|mistralai)\//i.exec(label);
    const providers = { openai: "OpenAI", "meta-llama": "Meta", qwen: "Alibaba", google: "Google", "deepseek-ai": "DeepSeek", mistralai: "Mistral AI" };
    return { program: "Browser API", provider: providers[match?.[1].toLowerCase()] ?? "Unspecified", name: label };
  }
  return { program: "Regardless", provider: "Unspecified", name: label };
}
/** Standard users get only Ollama and Groq. Claude, Codex and OpenAI need a superuser. */
export function askModelAllowed(id, superuser = false, browser = false) {
  if (typeof id !== "string") return false;
  if (["browser-device","browser-groq","browser-cloudflare","browser-gemini"].includes(id)) return browser === true;
  if (id.startsWith("host-ollama") || id === "host-groq" || id === "session-groq") return true;
  if (superuser !== true) return false;
  return id === "host-openai" || id.startsWith("host-claude-code") || id.startsWith("host-codex-cli") || id.startsWith("browser-remote:");
}
/** Pick a ready default, but never override an explicit AI-off choice. */
export function resolveAskModel(available, preferred, recommended, discovered) {
  if (preferred === "") return { state: "off", id: "" };
  if (preferred && available.has(preferred)) return { state: "ready", id: preferred };
  const local = available.get(recommended)?.local === true ? recommended
    : [...available].find(([, option]) => option.local === true)?.[0];
  if (preferred === "host-ollama" && local?.startsWith("host-ollama:"))
    return { state: "ready", id: local };
  const oldClaude = /^host-claude-code:(haiku|sonnet|opus)$/.exec(preferred ?? "");
  if (oldClaude) {
    const family = "host-claude-code:claude-" + oldClaude[1] + "-";
    const detected = [...available.keys()].filter(id => id.startsWith(family));
    if (detected.length === 1) return { state: "ready", id: detected[0] };
  }
  const ready = [...available.keys()];
  // Do not automatically choose a paid OpenAI API or a custom endpoint.
  const automatic =
    local ??
    ["session-groq", "browser-groq", "host-groq", "browser-gemini", "browser-cloudflare"].find((id) => available.has(id)) ??
    ready.find((id) => /^host-claude-code:claude-haiku-/.test(id)) ??
    ready.find((id) => /^host-claude-code:claude-sonnet-/.test(id)) ??
    ready.find((id) => /^host-codex-cli:.*(?:luna|mini)/.test(id)) ??
    ready.find((id) => id.startsWith("host-codex-cli:")) ??
    ready.find((id) => /^host-claude-code:claude-(?:opus|fable)-/.test(id));
  if (automatic) return { state: "ready", id: automatic, automatic: true, local: automatic === local };
  return { state: !discovered ? "checking" : preferred ? "unavailable" : "unselected", id: "" };
}
export function mountHomeAsk({ context, plan, open, clear, profile, onQuestion, readModels, researchScope, nativePlan, nativePoint, rememberedPlace, homeContext, showResearch, weatherView, weatherUi, appAction }) {
  const agentAccess=mountAgentAccess(document.querySelector("#home-agent-access"));
  const rail = document.querySelector("#home-ask");
  const dialog = document.querySelector("#home-ask-transcript-dialog");
  const conversation = document.querySelector("#home-ask-conversation");
  const history = rail.querySelector("[data-ask-messages]");
  const answerScroll = createWeatherAnswerScroll(history);
  // The forecast is a live, stateful component. Move that one DOM node rather
  // than snapshotting markup, duplicating IDs, or inventing another renderer.
  const weatherHome = weatherView?.parentNode;
  const weatherAnchor = document.createComment("weather card home");
  if (weatherHome) weatherView.before(weatherAnchor);
  let chatWeatherRow;
  function leaveTranscript() {
    if (dialog.open) { restoreWeatherView(); dialog.close(); }
  }
  function restoreWeatherView() {
    if (!chatWeatherRow) return;
    if (weatherAnchor.parentNode) weatherAnchor.after(weatherView);
    chatWeatherRow.remove();
    chatWeatherRow = undefined;
  }
  function mountChatWeather() {
    if (!weatherHome || !dialog.open || large.matches || chatWeatherRow) return;
    chatWeatherRow = node("li", "home-ask-chat-weather");
    chatWeatherRow.setAttribute("aria-label", "Weather");
    history.prepend(chatWeatherRow);
    chatWeatherRow.append(weatherView);
  }
  function clearTranscript() {
    answerScroll.reset();
    restoreWeatherView();
    history.replaceChildren();
    mountChatWeather();
  }
  const inputArea = document.querySelector("#home-ask-input-area");
  const form = document.querySelector("#home-ask-composer");
  const input = form.querySelector("textarea");
  const slash=mountAskSlash(input,inputArea,entry=>{
    if(controller)return;
    if(entry.example){ input.value=entry.example;input.focus();resizeComposer();return; }
    input.value="/"+entry.name;
    form.requestSubmit();
  });
  function showSlashCommands(){
    input.value="/";
    input.focus({preventScroll:true});
    resizeComposer();
    slash.sync(true);
  }
  const resizeComposer = () => {
    input.style.height = "0px";
    input.style.height = input.scrollHeight + "px";
  };
  input.addEventListener("input", resizeComposer);
  let composerWidth = -1;
  new ResizeObserver(([entry]) => {
    if (!entry || entry.contentRect.width === composerWidth) return;
    composerWidth = entry.contentRect.width;
    resizeComposer();
  }).observe(form);
  input.addEventListener("keydown", (event) => {
    if(slash.onKey(event)){event.preventDefault();event.stopPropagation();return;}
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!controller) form.requestSubmit();
  });
  const send = form.querySelector("[data-ask-send]");
  const sendIcon = send.querySelector("[data-ask-send-icon]");
  const stopIcon = send.querySelector("[data-ask-stop-icon]");
  const mic = form.querySelector("[data-ask-mic]");
  const transcript = document.querySelector("[data-ask-transcript]");
  const optionsToggle = document.querySelector("#home-forecast-menu-toggle");
  const close = dialog.querySelector("[data-ask-close]");
  const mobileDock = document.querySelector("#home-ask-mobile");
  const savedPanel = dialog.querySelector("[data-ask-saved]");
  const savedButton = dialog.querySelector("[data-ask-saved-open]");
  const endButton = dialog.querySelector("[data-ask-end]");
  const resetButton = node("button", "home-ask-reset");
  resetButton.type = "button";
  resetButton.title = "Clear chat and return to forecast";
  resetButton.setAttribute("aria-label", resetButton.title);
  resetButton.hidden = true;
  const resetIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  resetIcon.setAttribute("viewBox", "0 0 24 24");
  resetIcon.setAttribute("aria-hidden", "true");
  const resetPath = document.createElementNS(resetIcon.namespaceURI, "path");
  resetPath.setAttribute("d", "m3 11 9-7 9 7M5 10v10h5v-5h4v5h5V10");
  resetIcon.append(resetPath);
  resetButton.append(resetIcon, node("span", "", "Clear & home"));
  endButton.setAttribute("aria-label", resetButton.title);
  endButton.title = resetButton.title;
  document.querySelector(".home-ask-model-picker").append(resetButton);
  const store = savedWeatherChats(profile);
  const model = document.querySelector("#home-ask-model");
  const modelLabel = model.querySelector("span");
  const modelOptions = document.querySelector("#home-ask-model-options");
  const modelRows = () => [...modelOptions.querySelectorAll("button")];
  let program = null, provider = null, onlyProvider = false;
  function closeModelOptions(restoreFocus = false) {
    if (modelOptions.hidden) return;
    modelOptions.hidden = true;
    model.setAttribute("aria-expanded", "false");
    if (restoreFocus) model.focus({ preventScroll: true });
  }
  function openModelOptions(fallback = 0) {
    program = provider = null;
    onlyProvider = false;
    renderModels();
    modelOptions.hidden = false;
    model.setAttribute("aria-expanded", "true");
    const rows = modelRows();
    (rows.find(row => row.hasAttribute("aria-current")) ?? rows.at(fallback))?.focus();
    void loadModelsIfNeeded();
  }
  model.addEventListener("click", () => modelOptions.hidden ? openModelOptions() : closeModelOptions(true));
  model.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    openModelOptions(event.key === "ArrowUp" ? -1 : 0);
  });
  modelOptions.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeModelOptions(true);
      return;
    }
    const rows = modelRows();
    const index = rows.indexOf(document.activeElement);
    const next = { ArrowDown: (index + 1) % rows.length, ArrowUp: (index + rows.length - 1) % rows.length, Home: 0, End: rows.length - 1 }[event.key];
    if (typeof next !== "number") return;
    event.preventDefault();
    rows[next]?.focus();
  });
  document.addEventListener("pointerdown", event => {
    if (!model.parentElement.contains(event.target)) closeModelOptions();
  });
  model.parentElement.addEventListener("focusout", event => {
    if (event.relatedTarget && !model.parentElement.contains(event.relatedTarget)) closeModelOptions();
  });
  const modelKey = "regardless.home-ask.selected-model:" + profile;
  const browserOnly = document.documentElement.dataset.runtime === "browser";
  const groq = createAskGroqConnection(undefined, browserOnly ? checksum() : null);
  const connect = document.querySelector("#home-ask-connect");
  const groqForm = connect.querySelector("[data-ask-groq-connect]");
  const groqInput = groqForm.querySelector("input");
  const browserSetup = connect.querySelector("[data-home-ask-model]");
  const help = connect.querySelector("[data-ask-connect-help]");
  const connectStatus = connect.querySelector("[role=status]");
  let preferred = null, connectRequest;
  let catalog = {}, visibleChoice = "", modelState = "checking", automaticCloud = false;
  let discovery = null, discovered = false, lastDiscovery = 0;
  const programProviders = new Map();
  try { preferred = localStorage.getItem(modelKey); } catch { /* Session storage can still be available. */ }
  try { preferred = sessionStorage.getItem(modelKey) ?? preferred; } catch { /* Use the saved preference. */ }
  function rememberModel(id) {
    preferred = id;
    try { sessionStorage.setItem(modelKey, id); } catch { /* Selection works in memory. */ }
    // A browser-connected model/key can disappear when its tab closes.
    if (id === "session-groq" || ["browser-groq","browser-cloudflare"].includes(id) || id.startsWith("browser-remote:")) return;
    try {
      localStorage.setItem(modelKey, id);
    } catch {
      /* Session storage is enough in this tab. */
    }
  }
  function renderModels() {
    const available = new Map();
    for (const option of [...(Array.isArray(catalog.models) ? catalog.models.slice(0, 64) : []), groq.model()]) {
      if (
        !option ||
        typeof option.id !== "string" ||
        typeof option.label !== "string" ||
        !/^[\w./:-]{1,160}$/.test(option.id) ||
        /^setup-/.test(option.id) ||
        !option.label.trim() ||
        available.has(option.id) ||
        !askModelAllowed(option.id, catalog.superuser === true, browserOnly)
      )
        continue;
      const label = option.label.trim().slice(0, 140);
      available.set(option.id, { ...option, ...(option.id === "browser-device" ? { local: true } : {}), label, ...modelIdentity(option.id, label, option.provider) });
    }
    const choice = resolveAskModel(available, preferred, catalog.preferred, discovered);
    visibleChoice = choice.id;
    modelState = choice.state;
    automaticCloud = choice.automatic === true && choice.local !== true;
    const selected = available.get(visibleChoice);
    const label = selected
      ? selected.name + " · " + selected.program
      : {
          off: "AI off",
          checking: "Finding models…",
          unavailable: "Model unavailable",
          unselected: available.size ? "Choose model" : "AI unavailable",
        }[modelState];
    const options = [...available.values()];
    programProviders.clear();
    for (const choice of options) {
      if (!programProviders.has(choice.program)) programProviders.set(choice.program, new Set());
      programProviders.get(choice.program).add(choice.provider);
    }
    if (program && !options.some(choice => choice.program === program)) program = provider = null;
    if (provider && !options.some(choice => choice.program === program && choice.provider === provider)) provider = null;
    modelLabel.textContent = label;
    model.setAttribute("aria-label", "Ask model: " + label);
    model.title = choice.automatic ? (preferred ? "Saved model unavailable; selected " + label : "Selected automatically") : "";
    const focused = modelOptions.contains(document.activeElement) ? document.activeElement.dataset.choice : undefined;
    const row = (name, id, selected = false, detail) => {
      const button = node("button", "home-ask-model-row");
      button.type = "button";
      button.dataset.choice = id;
      button.append(node("span", "", name));
      if (detail) button.append(node("small", "home-ask-model-detail", detail));
      if (selected) {
        button.setAttribute("aria-current", "true");
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("viewBox", "0 0 16 16");
        icon.setAttribute("aria-hidden", "true");
        const path = document.createElementNS(icon.namespaceURI, "path");
        path.setAttribute("d", "m3.5 8 3 3 6-6");
        icon.append(path);
        button.append(icon);
      }
      return button;
    };
    const step = node("div", "home-ask-model-step");
    if (program) {
      const back = row("‹", "back");
      back.setAttribute("aria-label", provider && !onlyProvider ? "Back to providers" : "Back to programs");
      step.append(back);
    }
    const heading = node("span", "", provider ? "Model" : program ? "Provider" : "Program");
    step.append(heading);
    if (program) step.append(node("small", "", provider ?? program));
    const primary = provider
      ? options.filter(choice => choice.program === program && choice.provider === provider)
          .map(choice => row(choice.name, choice.id, choice.id === visibleChoice, choice.detail))
      : program
        ? [...(programProviders.get(program) ?? [])]
            .map(name => row(name, "provider:" + name, selected?.program === program && selected.provider === name))
        : [row("AI off", "", modelState === "off", "Exact searches only"), ...[...new Set(options.map(choice => choice.program))]
            .map(name => row(name, "program:" + name, selected?.program === name))];
    const setup = node("div", "home-ask-model-actions");
    if (!program) {
      const detected = (Array.isArray(catalog.runners) ? catalog.runners.slice(0, 12) : [])
        .filter(runner => runner && typeof runner.label === "string" && !runner.available);
      for (const runner of detected) {
        const info = node("div", "home-ask-model-row home-ask-model-detected");
        info.append(node("span", "", runner.label.slice(0, 80)), node("small", "", runner.unsupported ? "Interactive only" : "Not ready"));
        primary.push(info);
      }
      if (!options.length && discovered) {
        const note = node("p", "home-ask-model-row", browserOnly
          ? "AI is unavailable on this deployment. Exact weather searches still work."
          : "No models connected to this host. Connect Groq or set up a local model.");
        setup.append(note);
      }
      if (!browserOnly && !["host-groq", "session-groq", "browser-groq"].some((id) => available.has(id))) setup.append(row("Connect Groq…", "setup-groq"));
      if (!browserOnly && !options.some((choice) => choice.program === "Ollama")) setup.append(row("Set up Ollama…", "setup-ollama"));
      if (catalog.superuser === true) setup.append(row("Installed AI tools…", "setup-runners"));
      setup.append(row("Refresh models", "setup-refresh"));
    }
    const disclosure = program === "Kilo Code"
      ? [node("p", "home-ask-model-disclosure", "Kilo’s free service may log or use prompts for training.")]
      : program === "Freepi"
        ? [node("p", "home-ask-model-disclosure", "Freepi may store, train on, or share free-session prompts.")]
        : [];
    modelOptions.replaceChildren(step, ...disclosure, ...primary, ...(program ? [] : [setup]));
    if (!modelOptions.hidden && focused !== undefined) {
      (modelRows().find(button => button.dataset.choice === focused) ?? modelRows()[0])?.focus();
    }
  }
  function showSetup(which) {
    help.replaceChildren();
    connectStatus.textContent = "";
    groqForm.hidden = which !== "setup-groq";
    const additional = which==="setup-cloudflare";
    if(browserSetup)browserSetup.hidden=!additional;
    if(additional && browserSetup) {
      connect.querySelector("h2").textContent="Connect Cloudflare";
      if(!connect.open)connect.showModal();
      browserSetup.dispatchEvent(new CustomEvent("regardless-browser-ai-setup",{detail:which.slice(6)}));
      return;
    }
    connect.querySelector("h2").textContent = which === "setup-groq" ? "Connect Groq" : which === "setup-ollama" ? "Local Qwen" : "Installed AI tools";
    if (which === "setup-groq") {
      const link = node("a", "", "Get a Groq key");
      link.href = "https://console.groq.com/keys";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      help.append(node("p", "", "Groq’s free tier requires a key. A key entered here stays in this tab."), link);
      if (browserOnly) {
        help.append(node("p", "", "A key saved on your computer stays on that host and isn’t copied to this browser."));
      } else {
        const permanent = node("p", "", "To save a key on this host, paste it at startup in ");
        permanent.append(node("code", "", "npm run dev"), document.createTextNode(" or "), node("code", "", "npm run start"), document.createTextNode("."));
        help.append(permanent);
      }
    } else if (which === "setup-ollama") {
      help.append(node("p", "", "If you just started Regardless, Qwen may still be downloading. Check the startup terminal, then refresh the model list."));
    } else {
      const rows = Array.isArray(catalog.runners) ? catalog.runners.slice(0, 12) : [];
      if (rows.length) {
        const list = node("ul");
        for (const runner of rows) if (typeof runner?.label === "string") {
          list.append(node("li", "", runner.label.slice(0, 80) + ": " +
            (runner.available ? "Available" : (typeof runner.reason === "string" ? runner.reason.slice(0, 160) : "Not connected"))));
        }
        help.append(list);
        const review = node("a", "", "Review local AI tools");
        review.href = "./ai-tools";
        review.target = "_blank";
        review.rel = "noopener";
        help.append(review);
      } else {
        const runtime = document.documentElement.dataset.runtime;
        const message = runtime === "browser"
          ? "Browser-only mode can’t see tools installed on the host."
          : catalog.localToolAccess === true
            ? "No supported AI tools detected. Check the startup terminal for what Regardless found."
            : "Open Regardless directly on localhost to see the host’s installed AI tools.";
        help.append(node("p", "", message));
      }
    }
    if (!connect.open) connect.showModal();
    if (which === "setup-groq") groqInput.focus();
  }
  modelOptions.addEventListener("click", event => {
    const button = event.target.closest("button[data-choice]");
    if (!button || !modelOptions.contains(button)) return;
    const id = button.dataset.choice;
    if (id === "back" || id.startsWith("program:") || id.startsWith("provider:")) {
      const previous = provider && !onlyProvider ? "provider:" + provider : program ? "program:" + program : null;
      if (id === "back") {
        if (provider && !onlyProvider) provider = null;
        else { program = provider = null; onlyProvider = false; }
      } else if (id.startsWith("program:")) {
        program = id.slice(8);
        const providers = programProviders.get(program);
        onlyProvider = providers?.size === 1;
        provider = onlyProvider ? [...providers][0] : null;
      } else provider = id.slice(9);
      renderModels();
      const rows = modelRows().filter(row => row.dataset.choice !== "back");
      ((id === "back" ? rows.find(row => row.dataset.choice === previous) : rows.find(row => row.hasAttribute("aria-current"))) ?? rows[0])?.focus();
      return;
    }
    closeModelOptions(true);
    if (id === "setup-refresh") void loadModels();
    else if (id.startsWith("setup-")) showSetup(id);
    else {
      rememberModel(id);
      renderModels();
    }
  });
  connect.addEventListener("regardless-browser-ai-connected",event=>{
    if (event.detail!=="cloudflare") return;
    rememberModel("browser-"+event.detail);
    void loadModels();
    connect.close();
  });
  connect.addEventListener("close", () => {
    connectRequest?.abort();
    groqInput.value = "";
    model.focus({ preventScroll: true });
    void loadModels();
  });
  groqForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    connectRequest?.abort();
    const controller = new AbortController();
    connectRequest = controller;
    const value = groqInput.value;
    groqInput.value = "";
    const submit = groqForm.querySelector("button");
    submit.disabled = true;
    connectStatus.textContent = "Checking access…";
    try {
      const choice = await groq.connect(value, controller.signal);
      if (!controller.signal.aborted) {
        rememberModel(choice.id);
        renderModels();
        connect.close();
      }
    } catch (error) {
      if (!controller.signal.aborted) connectStatus.textContent = error instanceof Error ? error.message : "Couldn’t connect to Groq.";
    } finally {
      if (connectRequest === controller) submit.disabled = false;
    }
  });
  function loadModels() {
    if (discovery) return discovery;
    discovery = (async () => {
      try {
        const data = await Promise.resolve().then(readModels);
        catalog = data ?? {};
      } catch { /* Keep the last known catalog if a refresh fails. */ }
      finally {
        discovered = true;
        lastDiscovery = Date.now();
        discovery = null;
        renderModels();
      }
    })();
    return discovery;
  }
  function loadModelsIfNeeded() {
    // Recheck on use, not a timer. Qwen and host CLIs may finish startup after the page loads.
    const age = modelState === "ready" ? 30_000 : 2_000;
    return discovery ?? (!discovered || (modelState !== "off" && Date.now() - lastDiscovery >= age) ? loadModels() : undefined);
  }
  window.addEventListener("regardless-browser-model-change", () => void loadModels());
  void loadModels();
  renderModels();
  const settings = dialog.querySelector("details");
  const latest = document.querySelector("#home-ask-live");
  const large = window.matchMedia("(min-width: 1040px)");
  let controller,
    selectedEntry,
    previous,
    turn = 0,
    activeKey = "";
  let chat = null;
  let addressChat = weatherChatId(new URL(location.href));
  const snapshots = new Map();
  let openingSearch = false, pendingReply;
  const wordingStore = savedWeatherWording(profile);
  const feedback = savedWeatherFeedback(profile);
  const planDialog = node("dialog", "home-ask-plan-dialog");
  planDialog.setAttribute("aria-labelledby", "home-ask-plan-title");
  const planHeading = node("h2", "", "Weather plan");
  planHeading.id = "home-ask-plan-title";
  const planClose = node("button", "home-ask-plan-icon");
  const planCopy = node("button", "home-ask-plan-icon");
  const planForget = node("button", "home-ask-plan-icon");
  function planIcon(button, label, path) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const line = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    line.setAttribute("d", path);
    svg.append(line);
    button.append(svg);
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    return button;
  }
  planIcon(planClose, "Close plan details", "m6 6 12 12M18 6 6 18");
  planIcon(planCopy, "Copy query path", "M8 8h11v12H8zM15 8V4H4v12h4");
  planIcon(planForget, "Forget learned wording", "M5 7h14m-12 0 1 13h8l1-13M9 7V4h6v3m-4 4v5m2-5v5");
  const planHeader = node("header", "home-ask-plan-header");
  planHeader.append(planHeading, planForget, planCopy, planClose);
  const planOrigin = node("small", "home-ask-plan-origin");
  const planSummary = node("p", "home-ask-plan-summary");
  const planPath = node("pre", "home-ask-plan-path");
  const planCode = node("code");
  planPath.append(planCode);
  const planNotice = node("small", "home-ask-plan-origin");
  planNotice.setAttribute("role", "status");
  const planEvidence = node("div","home-ask-plan-evidence");
  const planAttempts = node("div","home-ask-plan-attempts");
  planDialog.append(planHeader, planOrigin, planSummary, planPath, planAttempts, planEvidence, planNotice);
  function paintPlanAttempts(attempts) {
    planAttempts.replaceChildren();
    if(!Array.isArray(attempts) || !attempts.length)return;
    const list=node("ol");
    const labels={accepted:"Accepted",rejected:"Rejected",unavailable:"Unavailable",verified:"Verified app query"};
    for(const item of attempts.slice(0,5)){
      if(!labels[item?.state]) continue;
      const entry=node("li");
      entry.append(node("strong","",item.state==="verified" ? labels.verified : "Attempt "+item.number+" · "+labels[item.state]));
      if(item.summary)entry.append(node("small","",cleanAskLanguage(item.summary)));
      if(typeof item.path==="string" && item.path.startsWith("/"))entry.append(node("code","",item.path.slice(0,520)));
      if(item.reason)entry.append(node("small","",cleanAskLanguage(item.reason)));
      list.append(entry);
    }
    planAttempts.append(node("h3","","Plan attempts"),list);
  }
  document.body.append(planDialog);
  let planTrigger;
  planClose.onclick = () => planDialog.close();
  planDialog.addEventListener("close", () => {
    if (planTrigger?.getClientRects().length) planTrigger.focus({ preventScroll: true });
    else if (send.getClientRects().length) send.focus({ preventScroll: true });
  });
  planCopy.onclick = async () => {
    const path = planCode.textContent;
    try {
      await navigator.clipboard.writeText(path);
      planNotice.textContent = "Query copied.";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(planCode);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      planNotice.textContent = "Query selected. Copy it with your browser.";
    }
  };
  let openResearchPlan;
  function paintResearchEvidence(workflow) {
    planEvidence.replaceChildren();
    if (!workflow) return;
    if(Array.isArray(workflow.native) && workflow.native.length){
      const native=node("ol","home-ask-research-steps");
      for(const step of workflow.native.slice(0,64)){
        const item=node("li");
        item.append(node("strong","",cleanAskLanguage(step.label).slice(0,100)));
        if(step.detail)item.append(node("code","",String(step.detail).slice(0,180)));
        native.append(item);
      }
      planEvidence.append(node("h3","","Claude Code activity"),native);
    }
    const steps = node("ol","home-ask-research-steps");
    const state = { found:"Found", missing:"No result", unavailable:"Unavailable",
      "already-checked":"Already checked",blocked:"Blocked",running:"Started" };
    for (const step of [...(Array.isArray(workflow.steps) ? workflow.steps : []),...(Array.isArray(workflow.active) ? workflow.active : [])].slice(0,36)) {
      const item = node("li");
      const prefix = ({ "weather-summary":"Weather", "weather-day":"Weather", "web-search":"Web", "inspect-ui":"Card", "annotate-ui":"Card" })[step.tool] ?? "Skipped";
      item.append(node("strong","",prefix + " · " + cleanAskLanguage(step.label)),
        node("small","", (state[step.status] ?? "Checked") + (step.date ? " · " + step.date : "") +
          (step.reading ? " · " + cleanAskLanguage(step.reading) : "")));
      if (typeof step.path === "string" && /^\/[a-z0-9./+-]{1,450}$/i.test(step.path)) {
        const proposed = step.prefix ?? workflow.prefix ?? "/here";
        const prefix = typeof proposed === "string" && /^\/(?:here|in\/[a-z0-9.%'~/-]+|at\/[+\d./-]+)$/i.test(proposed) ? proposed : "/here";
        const href = new URL(prefix+step.path,location.origin);
        if (href.origin === location.origin && !href.hash) {
          const code=node("a","home-ask-research-path",step.path);
          code.href=href.href;
          code.target="_blank";
          code.rel="noopener noreferrer";
          item.append(code);
        }
      }
      steps.append(item);
    }
    if (steps.childElementCount) planEvidence.append(node("h3","","App tool activity"),steps);
    const asLinks = (sources) => {
      const list=node("ul","home-ask-research-sources");
      for (const source of sources) {
        const href=webCitationLink(source.url);
        if (!href) continue;
        const entry=node("li"), link=node("a","",cleanAskLanguage(source.title) || "Public source");
        link.href=href;
        link.target="_blank";
        link.rel="noopener noreferrer";
        entry.append(link);
        list.append(entry);
      }
      return list;
    };
    const cited=Array.isArray(workflow.sources) ? workflow.sources : [];
    const all=(Array.isArray(workflow.steps) ? workflow.steps : []).flatMap(step=>step.sources ?? []);
    const seen=new Set();
    const links=asLinks((cited.length ? cited : all).filter(source=>{
      if (!source || seen.has(source.url)) return false;
      seen.add(source.url);return true;
    }).slice(0,14));
    if (links.childElementCount) planEvidence.append(node("h3","",cited.length ? "Cited sources" : "Sources found"),links);
  }
  function paintPlanPreview(target, info) {
    const details = planIcon(node("button", "home-ask-plan-icon"), "Show plan details",
      "M5 5h14v14H5zM8 9h8M8 13h8M8 16h5");
    details.setAttribute("aria-haspopup", "dialog");
    details.onclick = () => {
      planTrigger = details;
      planOrigin.textContent = info.origin + " · " + info.action;
      planSummary.textContent = info.summary;
      planCode.textContent = info.path;
      planCopy.hidden = planPath.hidden = !info.path;
      openResearchPlan = info.workflow;
      paintPlanAttempts(info.attempts);
      paintResearchEvidence(openResearchPlan);
      planForget.hidden = !wordingStore.has(info.wordingId);
      planForget.onclick = () => {
        if (!wordingStore.forget(info.wordingId)) { planNotice.textContent = "Couldn’t forget this wording."; return; }
        planForget.hidden = true;
        planClose.focus();
        planNotice.textContent = "Forgot this wording.";
      };
      planNotice.textContent = "";
      if (!planDialog.open) planDialog.showModal();
      planClose.focus();
    };
    const copy = node("div", "home-ask-plan-preview");
    copy.append(node("small", "", info.origin + " · " + info.action), node("span", "", info.summary));
    target.replaceChildren(copy, details);
  }
  const mobileAction = node("div", "home-ask-mobile-action");
  mobileAction.hidden = true;
  const mobileClarification = node("section", "home-ask-mobile-clarification");
  mobileClarification.hidden = true;
  const mobileRejection = node("div", "home-ask-mobile-rejection");
  mobileRejection.hidden = true;
  const mobileReply=node("div","home-ask-mobile-reply");
  mobileReply.hidden=true;
  // The phone preview floats over the forecast, never in the composer's layout row.
  const mobileTurn = node("section", "home-ask-mobile-turn");
  mobileTurn.setAttribute("aria-label", "Latest weather conversation");
  mobileTurn.hidden = true;
  const mobileQuestion = node("div", "home-ask-mobile-question");
  const mobileControls = node("div", "home-ask-mobile-turn-controls");
  function turnButton(label, shape, action) {
    const button = node("button", "home-ask-mobile-turn-button");
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(icon.namespaceURI, "path");
    path.setAttribute("d", shape);
    icon.append(path);
    button.append(icon);
    button.onclick = action;
    return button;
  }
  mobileControls.append(
    turnButton("Open conversation", "M20 16H7l-4 4V5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1Z M7 8h10 M7 12h7", () => openTranscript()),
    turnButton("Hide conversation preview", "m6 6 12 12M18 6 6 18", () => {
      mobileTurn.hidden = true;
      send.focus({ preventScroll: true });
    }),
  );
  const mobileTurnHeader = node("div", "home-ask-mobile-turn-header");
  mobileTurnHeader.append(mobileQuestion, mobileControls);
  mobileTurn.append(mobileTurnHeader, mobileReply, mobileClarification, mobileRejection, mobileAction);
  mobileDock.append(mobileTurn);
  function startMobileTurn(question) {
    mobileAction.hidden = true;
    mobileQuestion.textContent = question;
    mobileTurn.hidden = false;
    mobileTurn.setAttribute("data-working", "");
    showMobileReply("Looking…");
  }
  function endMobileTurn(text) {
    mobileTurn.removeAttribute("data-working");
    if (text) {
      // The active clarification already renders the prompt with its answer choices.
      showMobileReply(mobileClarification.hidden ? text : "");
    }
  }
  function clearMobileTurn() {
    mobileTurn.hidden = true;
    mobileTurn.removeAttribute("data-working");
    mobileQuestion.textContent = "";
    mobileAction.hidden = true;
    showMobileReply("");
  }
  function showMobileReply(text) {
    mobileReply.textContent=typeof text==="string" ? text : "";
    mobileReply.hidden=!mobileReply.textContent;
  }
  function revealRejectedReply(message, reply) {
    if (typeof reply !== "string" || !reply.trim()) return;
    const disclosure = () => {
      const details = node("details", "home-ask-rejected");
      details.append(node("summary", "", "Show Claude’s reply"), node("pre", "", reply.slice(0, 2000)));
      return details;
    };
    message.append(disclosure());
    if (!large.matches && !dialog.open) {
      mobileRejection.replaceChildren(disclosure());
      mobileRejection.hidden = false;
    }
  }
  function clearClarificationControls() {
    mobileClarification.hidden=true;
    showMobileReply("");
    mobileClarification.replaceChildren();
    history.querySelectorAll(".home-ask-clarification-choices").forEach(group=>group.remove());
  }
  function paintDraftFiles(message, files){
    if(!Array.isArray(files) || !files.length)return;
    const details=node("details","home-ask-native-steps");
    const valid=files.slice(0,2).filter(file=>file && typeof file.path==="string" &&
      /^[a-z0-9_./-]{1,180}$/i.test(file.path) && typeof file.text==="string" && file.text.length<=6500);
    if(!valid.length)return;
    details.append(node("summary","","Draft files ("+valid.length+")"));
    for(const file of valid){
      const button=node("button","home-ask-result-link","Download "+file.path);
      button.type="button";
      button.onclick=()=>{
        const target=node("a");
        const url=URL.createObjectURL(new Blob([file.text],{type:"text/plain;charset=utf-8"}));
        target.href=url;target.download=file.path.split("/").at(-1)+".draft.txt";target.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      };
      details.append(button);
    }
    message.append(details);
  }
  function paintNativeProgress(message,steps) {
    if(!Array.isArray(steps) || steps.length<1) return;
    const details=node("details","home-ask-native-steps");
    const list=node("ol","");
    for(const step of steps.slice(0,64)) {
      if(!step || typeof step.label!=="string") continue;
      const item=node("li","",cleanAskLanguage(step.label).slice(0,100));
      if(typeof step.detail==="string") item.append(node("code","",step.detail.slice(0,180)));
      list.append(item);
    }
    details.append(node("summary","",list.children.length+(list.children.length===1 ? " research step" : " research steps")),list);
    message.append(details);
  }
  function paintClarification(message,entry,active) {
    const clarify=normalizeAskClarification(entry.clarification,{allowEstimate:true});
    if(!clarify) return;
    const section=node("section","home-ask-clarification");
    const standalone=message.textContent.trim()===clarify.question;
    if(!standalone) section.append(node("p","home-ask-clarification-question",clarify.question));
    if(active) {
      const choices=()=>{
        const group=node("div","home-ask-clarification-choices");
        group.setAttribute("role","group");
        group.setAttribute("aria-label",clarify.question);
        for (const choice of clarify.choices) {
          const button=node("button","home-ask-clarification-choice",choice);
          button.type="button";
          button.onclick=()=>{
            if(controller || chat?.messages.at(-1)!==entry) return;
            if (large.matches) input.focus({preventScroll:true});
            void ask(choice);
          };
          group.append(button);
        }
        return group;
      };
      if(clarify.choices.length) section.append(choices());
      mobileClarification.replaceChildren(node("p","home-ask-clarification-question",clarify.question));
      if(clarify.choices.length) mobileClarification.append(choices());
      mobileClarification.hidden=false;
    }
    if(section.childElementCount) message.append(section);
  }
  function setBusy(busy) {
    send.type = busy ? "button" : "submit";
    send.title = busy ? "Stop search" : "Send";
    send.setAttribute("aria-label", send.title);
    sendIcon.toggleAttribute("hidden", busy);
    stopIcon.toggleAttribute("hidden", !busy);
  }
  const cancel = () => {
    mobileRejection.replaceChildren();
    mobileRejection.hidden = true;
    turn++;
    controller?.abort();
    controller = undefined;
    openingSearch = false;
    pendingReply = undefined;
    mobileTurn.removeAttribute("data-working");
    setBusy(false);
  };
  const status = (text) => {
    latest.textContent = text;
    if (pendingReply && mobileTurn.hasAttribute("data-working")) showMobileReply(text);
  };
  function bottom() {
    history.scrollTop = history.scrollHeight;
  }
  function focusWeatherAnswer(reply) {
    if (!dialog.open || large.matches || history.hidden || !reply) return false;
    const next=reply.nextElementSibling;
    const rendered=next?.matches(".home-ask-inline-research") ? next :
      reply.querySelector(".home-ask-match-content");
    if (!rendered) return false;
    let question=reply.previousElementSibling;
    while (question && question!==chatWeatherRow && question.dataset.role!=="you") question=question.previousElementSibling;
    if (!question || question===chatWeatherRow) return false;
    return answerScroll.focus(question,rendered,weatherView);
  }
  function layout() {
    if (dialog.open) {
      if (large.matches) { answerScroll.reset(); restoreWeatherView(); }
      else mountChatWeather();
      return;
    }
    (large.matches ? rail : dialog).append(conversation);
    (large.matches ? rail : mobileDock).append(inputArea);
    bottom();
  }
  large.addEventListener("change", layout);
  layout();
  function openTranscript() {
    if (dialog.open) return;
    if (optionsToggle.getAttribute("aria-expanded") === "true") optionsToggle.click();
    dialog.append(conversation, inputArea, latest);
    dialog.showModal();
    mountChatWeather();
    toggleSaved(false);
    close.focus({preventScroll:true});
    if (!focusWeatherAnswer([...history.querySelectorAll("[data-role=ask]")].at(-1))) bottom();
  }
  transcript.onclick = openTranscript;
  close.onclick = () => {
    restoreWeatherView();
    dialog.close();
  };
  dialog.addEventListener("cancel", event => {
    if (!event.defaultPrevented) restoreWeatherView();
  });
  function resetConversation() {
    const home = chat?.home ?? null;
    if (controller && pendingReply) stop();
    else cancel();
    dictation.stop();
    weatherUi?.clearScripts?.();
    closeModelOptions();
    settings.open = false;
    // The active pane clears, but the conversation remains in Saved chats.
    save();
    chat = null;
    addressChat = null;
    resetButton.hidden = true;
    writeChatAddress(null);
    previous = null;
    setSelected(null);
    snapshots.clear();
    clearTranscript();
    clearMobileTurn();
    clearClarificationControls();
    toggleSaved(false);
    input.value = "";
    resizeComposer();
    if (dialog.open) dialog.close();
    else document.querySelector("#home-place")?.focus({ preventScroll: true });
    const { signal, serial } = begin();
    void open({ view: "forecast", returnHome: true }, signal, undefined, home).then(() => {
      if (!signal.aborted) status("Chat cleared. Forecast restored.");
    }, () => {
      if (signal.aborted) return;
      clear();
      status("Chat cleared. The forecast couldn’t be restored.");
    }).finally(() => finish(serial));
  }
  endButton.onclick = resetButton.onclick = resetConversation;
  savedButton.onclick = () => {
    settings.open = false;
    toggleSaved(savedPanel.hidden);
    (savedPanel.hidden ? history : savedPanel.querySelector("button") ?? close).focus({preventScroll:true});
  };
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    answerScroll.reset();
    restoreWeatherView();
    dialog.after(latest);
    toggleSaved(false);
    layout();
    optionsToggle.focus({ preventScroll: true });
  });
  document.addEventListener("pointerdown", (event) => {
    if (settings.open && !settings.contains(event.target)) settings.open = false;
  });
  function setSelected(entry) {
    selectedEntry?.button?.setAttribute("aria-pressed", "false");
    selectedEntry = entry;
    entry?.button?.setAttribute("aria-pressed", "true");
  }
  function writeChatAddress(id) {
    const url = new URL(location.href);
    if (id) url.searchParams.set("chat", id);
    else url.searchParams.delete("chat");
    if (url.href !== location.href) {
      try { window.history.replaceState(window.history.state, "", url); } catch { /* The chat is still available in this tab. */ }
    }
  }
  function save() {
    if (!chat) return;
    resetButton.hidden = false;
    chat.updated = Date.now();
    if (store.save(chat)) writeChatAddress(chat.id);
    else status("This browser couldn’t save the chat. It’s still available in this tab.");
  }
  function toggleSaved(show) {
    savedPanel.hidden = !show;
    history.hidden = show;
    savedButton.setAttribute("aria-pressed", String(show));
    savedButton.textContent = show ? "Back to conversation" : "Saved chats";
    if (!show) {
      mountChatWeather();
      bottom();
      return;
    }
    savedPanel.replaceChildren();
    const chats = store.forPlace(activeKey);
    if (!chats.length) {
      savedPanel.append(node("p", "", "No saved chats for this place."));
    }
    for (const item of chats) {
      const first = item.messages.find((message) => message.role === "you")?.text;
      if (typeof first !== "string") continue;
      const button = node("button", "home-ask-saved-link");
      button.type = "button";
      button.append(
        node("strong", "", first.slice(0, 76)),
        node(
          "small",
          "",
          new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "numeric" }).format(item.updated),
        ),
      );
      button.onclick = () => resume(item);
      savedPanel.append(button);
    }
    const requests = feedback.list();
    if (requests.length) {
      const section = node("details", "home-ask-feedback");
      const list = node("ul");
      section.append(node("summary", "", "Feature requests (" + requests.length + ")"), list);
      for (const request of requests) list.append(node("li", "", request.capability + (request.count > 1 ? " · " + request.count + " requests" : "")));
      savedPanel.append(section);
    }
  }
  function makeReplyReopenable(message, reopen) {
    message.classList.add("home-ask-reopenable");
    message.addEventListener("click",event=>{
      if(event.defaultPrevented || event.target.closest("button,a,input,textarea,summary") ||
        window.getSelection()?.toString()) return;
      reopen();
    });
  }
  function savedResearchPresentation(entry,index) {
    const id = typeof entry?.presentation?.id==="string" && /^[a-z0-9-]{1,80}$/i.test(entry.presentation.id) ?
      entry.presentation.id : "reply-" + index;
    if (entry?.presentation?.tiles?.length || entry?.presentation?.charts?.length || entry?.presentation?.detail) return { ...entry.presentation,id };
    const workflow=entry?.action?.workflow;
    const tiles=(Array.isArray(workflow?.steps) ? workflow.steps : []).slice(0,6).flatMap(step=>{
      if(step.tile) return [step.tile];
      const query = typeof step.path==="string" && parseWeatherStatistics(step.path,context().today);
      const match = /^([+-]?[\d.,]+)\s*(days?|in|mm|cm|°[FC]|mph|km\/h)(?:\s*·\s*(.*))?$/i.exec(step.reading ?? "");
      if(!query?.aggregate || !match) return [];
      const field=query.field ?? query.groups?.[0]?.[0]?.field;
      return [{label:step.label,value:match[1],unit:match[2],note:match[3] ?? "",path:step.path,date:step.date,
        from:query.from,until:query.until,source:query.estimate ? "Historical estimate" : "Station records",
        effect:({snow:"snow",rain:"rain",wind:"wind",gust:"wind",clear:"clear"})[field] ?? ""}];
    });
    return tiles.length ? {id,title:"Weather answers",place:"",tiles} : null;
  }
  function rememberResearch(presentation,message,activate=false) {
    const entry={presentation,message,button:node("button","home-ask-result-link home-ask-research-open")};
    entry.button.type="button";
    entry.button.title="Reopen this weather answer";
    entry.button.setAttribute("aria-label",entry.button.title);
    entry.button.setAttribute("aria-pressed","false");
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    const stroke=document.createElementNS(svg.namespaceURI,"path");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    stroke.setAttribute("d","M13 5h6v6m0-6-8 8m7 0v6H5V6h6");
    svg.append(stroke);entry.button.append(svg);
    const reopen=()=>{
      cancel();
      if(dialog.open && large.matches) dialog.close();
      if(openResearchPresentation(presentation,message)) {
        setSelected(entry);
        status("Showing " + (presentation.title ?? "weather answer").toLowerCase());
      }
    };
    entry.button.onclick=reopen;
    message.append(entry.button);
    makeReplyReopenable(message,reopen);
    if(activate) setSelected(entry);
    return entry;
  }
  function openResearchPresentation(presentation, message) {
    if (!(presentation?.tiles?.length || presentation?.charts?.length || presentation?.detail) || !showResearch) return false;
    const onOpen=tile=>{
      let card=tile.card ? validateAskCard(tile.card,context().today) : typeof tile.date==="string" && /^\d{4}-\d\d-\d\d$/.test(tile.date)
        ? validateAskCard({view:"history",date:tile.date},context().today)
        : automaticAskCard(tile.path,context(),{firstQuestion:true});
      if(tile.location && card) card=validateAskCard({...card,location:tile.location},context().today);
      if(!card) return;
      answerScroll.reset();
      const {signal,serial}=begin();
      void openCard(card,signal).then(()=>{
        if (!signal.aborted && chatWeatherRow && !history.hidden) history.scrollTop = 0;
      }).catch(error=>{
        if(!signal.aborted) status(error instanceof Error ? error.message : "Couldn’t open that result.");
      }).finally(()=>finish(serial));
    };
    if (!large.matches && dialog.open && message?.isConnected) {
      const following = message.nextElementSibling;
      const result = following?.classList.contains("home-ask-inline-research") ? following :
        node("li", "home-ask-inline-research");
      result.setAttribute("aria-label","Weather result");
      result.replaceChildren();
      if (presentation.place) result.append(node("p","home-ask-inline-place",cleanAskLanguage(presentation.place)));
      const body=node("div","");
      paintWeatherResearch(body,presentation,onOpen);
      result.append(body);
      if (result!==following) message.after(result);
      if (result!==history.lastElementChild) result.scrollIntoView({block:"nearest"});
      return true;
    }
    showResearch(presentation,onOpen);
    return true;
  }
  function resume(item, reopen = true) {
    cancel();
    clearMobileTurn();
    clear();
    snapshots.clear();
    setSelected(null);
    chat = item;
    resetButton.hidden = false;
    writeChatAddress(chat.id);
    const historyEntries = chat.messages.slice(-80);
    clearTranscript();
    clearClarificationControls();
    previous = null;
    let recent;
    const boards=new Map();
    const originalPlace=rememberedPlace?.();
    let lastNamedPlace = null;
    let legacyReplayPlace = originalPlace && { place:originalPlace, prefix:"/here" };
    const crossesPlaces=historyEntries.some(entry=>entry.card?.location || entry.replayPlace?.prefix?.startsWith("/in/"));
    for (const [index,entry] of historyEntries.entries()) {
      if (!["you", "ask"].includes(entry?.role) || typeof entry?.text !== "string") continue;
      const message = add(entry.role, entry.text.slice(0, 600));
      if (entry.role === "ask") {
        if (entry.action?.workflow || entry.nativeReply) {
          message.dataset.layout = "research";
          (entry.nativeReply ? paintClaudeConversation : paintResearchReply)(message,entry.text);
        }
        showAction(entry.action, message);
        const preview = matchPreview(entry.preview);
        if (preview) paintMatchPreview(message,preview);
      }
      let card = validateAskCard(entry.card, context().today);
      if (card && card.view !== "clarify") {
        if (entry.replayPlace) {
          legacyReplayPlace=entry.replayPlace;
          lastNamedPlace=null;
        } else if (card.location) {
          lastNamedPlace=card.location;
          legacyReplayPlace=null;
        } else if (lastNamedPlace) {
          card={...card,location:lastNamedPlace};
        }
        const replayPlace=entry.replayPlace ?? legacyReplayPlace;
        const missingReplayPlace=!replayPlace && !card.location && crossesPlaces;
        recent = remember({ card, annotations:entry.annotations, replayPlace, missingReplayPlace }, message, false);
      }
      if (entry.role === "ask") {
        const presentation=savedResearchPresentation(entry,index);
        if(presentation) {
          recent=rememberResearch(presentation,message);
          boards.set(presentation.id,recent);
        }
        paintClarification(message,entry,index===historyEntries.length-1);
        if(entry.chatReply && index===historyEntries.length-1) showMobileReply(entry.text);
        paintNativeProgress(message,entry.nativeProgress);
        paintDraftFiles(message,entry.drafts);
        showTiming(message, entry.timing);
      }
    }
    toggleSaved(false);
    const marker=new URL(location.href).searchParams.get("research");
    const board=marker==="1" ? [...boards.values()].at(-1) : marker ? boards.get(marker) : reopen ? (recent?.presentation ? recent : null) : null;
    if (board && openResearchPresentation(board.presentation,board.message)) {
      setSelected(board);
      if (reopen && dialog.open && large.matches) dialog.close();
    } else if (reopen) {
      if (recent?.result) void recall(recent);
      else input.focus();
    } else if (recent?.result) {
      // The weather address itself restores the visible card; don't replay
      // the last question on top of a different result or an ordinary grid.
      previous = recent.result.card;
    }
  }
  function add(role, text) {
    const item = node("li", "home-ask-message", cleanAskLanguage(text));
    item.dataset.role = role;
    history.append(item);
    const firstMessage=()=>chatWeatherRow?.nextElementSibling ?? history.firstElementChild;
    while (history.children.length > 120 && firstMessage() && firstMessage()!==chatWeatherRow) firstMessage().remove();
    while (firstMessage()?.matches(".home-ask-action, .home-ask-inline-research")) firstMessage().remove();
    bottom();
    return item;
  }
  function showAction(info, before) {
    if (!["AI translated", "AI attempted", "AI used tools", "No AI used", "Learned wording (no AI)"].includes(info?.origin) || !["App search", "App view", "2 steps", "Research", "Batch"].includes(info.action) ||
      typeof info.summary !== "string" || typeof info.path !== "string") return;
    const adjacent=before.previousElementSibling;
    const note=adjacent?.classList.contains("home-ask-action") ? adjacent : node("li","home-ask-action");
    const active=planDialog.open && (note.contains(planTrigger) || mobileAction.contains(planTrigger));
    paintPlanPreview(note, { ...info, summary: info.summary.slice(0, 2048), path: info.path.slice(0, 2048) });
    if(note!==adjacent)history.insertBefore(note,before);
    if(active){
      planOrigin.textContent=info.origin+" · "+info.action;
      planSummary.textContent=info.summary;
      planCode.textContent=info.path;
      planCopy.hidden=planPath.hidden=!info.path;
      openResearchPlan=info.workflow;
      paintPlanAttempts(info.attempts);
      paintResearchEvidence(info.workflow);
    }
    bottom();
  }
  function begin() {
    cancel();
    controller = new AbortController();
    setBusy(true);
    return { signal: controller.signal, serial: turn };
  }
  function finish(serial) {
    if (serial === turn) {
      controller = undefined;
      openingSearch = false;
      pendingReply = undefined;
      setBusy(false);
    }
  }
  function openCard(card, signal, snapshot, replayPlace) {
    openingSearch = card.view === "search";
    return open(card, signal, snapshot, replayPlace);
  }
  function stop() {
    if (!controller) return;
    const restoreGrid = openingSearch;
    const interrupted = pendingReply;
    cancel();
    if (interrupted) {
      const stopped = interrupted.record.action?.workflow ? "Research stopped." : "Search stopped.";
      interrupted.response.textContent = stopped;
      interrupted.record.text = stopped;
      endMobileTurn(stopped);
      interrupted.completeTiming();
      save();
    }
    if (restoreGrid) {
      setSelected(null);
      clear();
    }
    status(interrupted?.record.action?.workflow ? "Research stopped." : "Search stopped.");
  }
  send.addEventListener("click", event => { if (controller) { event.preventDefault(); stop(); } });
  form.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing || !controller) return;
    event.preventDefault();
    event.stopPropagation();
    stop();
  });
  async function recall(entry) {
    if(entry.result.missingReplayPlace) {
      const notice="This older reply doesn’t record its original location. Choose the place and ask again.";
      if(!entry.button.parentElement?.querySelector(".home-ask-replay-notice"))
        entry.button.after(node("small","home-ask-replay-notice",notice));
      status(notice);
      return;
    }
    if (dialog.open && large.matches) dialog.close();
    const { signal, serial } = begin();
    status("Reopening view…");
    try {
      const result = await openCard(entry.result.card, signal, snapshots.get(entry.button), entry.result.replayPlace);
      if (!signal.aborted) {
        setSelected(entry);
        previous = result.card;
        if (entry.result.annotations?.length) weatherUi?.restore(entry.result.annotations);
        if (chatWeatherRow && !history.hidden) history.scrollTop = 0;
        status("Showing " + askViewLabel(previous));
      }
    } catch (error) {
      if (!signal.aborted) status(error instanceof Error ? error.message : "This view couldn’t be reopened.");
    } finally {
      finish(serial);
    }
  }
  function remember(result, message, activate = true) {
    const label = askViewLabel(result.card);
    const entry = { result, button: node("button", "home-ask-result-link") };
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(icon.namespaceURI, "path");
    path.setAttribute("d", "M4 5h16v14H4zM4 9h16m-12 7 3-3 2 2 3-4");
    icon.append(path);
    entry.button.type = "button";
    entry.button.setAttribute("aria-pressed", "false");
    if (message.dataset.layout === "match") {
      entry.button.classList.add("home-ask-match-open");
      entry.button.title = result.card.view === "marine" ? "Show wave forecast" : "Show matched day";
      entry.button.setAttribute("aria-label",entry.button.title + " in the weather card");
      path.setAttribute("d","M13 5h6v6m0-6-8 8m7 0v6H5V6h6");
      entry.button.append(icon);
    } else if (result.annotations?.length) {
      entry.button.classList.add("home-ask-research-open");
      entry.button.setAttribute("aria-label","Reopen annotated forecast");
      entry.button.title="Reopen annotated forecast";
      entry.button.append(icon);
    } else entry.button.append(icon, node("span", "", label));
    entry.button.onclick = () => void recall(entry);
    message.append(entry.button);
    makeReplyReopenable(message,()=>void recall(entry));
    if (activate) {
      snapshots.set(entry.button, result);
      if (snapshots.size > 40) snapshots.delete(snapshots.keys().next().value);
      setSelected(entry);
    }
    bottom();
    return entry;
  }
  async function ask(raw,{dictated=false,showConversation=false}={}) {
    const startedAt = performance.now();
    const question = cleanAskLanguage(raw);
    const promptQuestion=askPromptText(question,dictated);
    if (!question || question.length > 600) { status("Enter a weather question."); return; }
    settings.open = false;
    const shortcut=askSlashCommand(question);
    if(question.trim()==="/" || shortcut?.action==="help"){showSlashCommands();return;}
    if(shortcut?.action==="clear"){resetConversation();return;}
    if(shortcut?.action==="model"){openModelOptions();return;}
    if(shortcut?.action==="access"){agentAccess.open("","remote");return;}
    if(shortcut?.action==="pair"){document.querySelector("#home-tab-agent-open")?.click();return;}
    if(shortcut?.action==="surf"){
      const surf=document.querySelector("#home-surf-open");
      if(surf && !surf.hidden && surf.getAttribute("aria-pressed")!=="true")surf.click();
      else if(!surf || surf.hidden)status("Choose a location to see the Surf forecast.");
      return;
    }
    if(shortcut?.example){
      input.value=shortcut.example;input.focus();resizeComposer();return;
    }
    if (showConversation && !large.matches) openTranscript();
    onQuestion?.();
    answerScroll.reset();
    const live = context();
    const priorQuestions = chat?.messages.filter(record => record.role === "you").map(record => record.text) ?? [];
    const firstQuestion = !priorQuestions.length;
    const waiting=normalizeAskClarification(chat?.messages.at(-1)?.clarification,{allowEstimate:true});
    const priorMessages=chat?.messages.slice(-6) ?? [];
    const recent = recentAskTurns(priorMessages,chat?.referenceDate ?? live.today,waiting);
    const retryCandidate=chat?.messages.at(-1)?.clarificationRetry;
    clearClarificationControls();
    const asOf = chat?.referenceDate ?? null;
    const here = asOf ? { ...live, today:asOf, selected:asOf } : live;
    const { signal, serial } = begin();
    toggleSaved(false);
    chat ??= { id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), place: activeKey,
      homeKey: activeKey, home: homeContext?.(), messages: [], updated: Date.now() };
    const currentChat = chat;
    const record = { role: "ask", text: "Stopped." };
    currentChat.messages.push({ role: "you", text: question, ...(dictated ? {dictated:true} : {}) }, record);
    currentChat.messages = currentChat.messages.slice(-80);
    save();
    add("you", question);
    const response = add("ask", "Looking…");
    let planEndedAt, stoppedAt, kind, plainAnswer, workflow;
    signal.addEventListener("abort", () => { stoppedAt = performance.now(); }, { once: true });
    function showClarification(clarification) {
      if(!clarification || waiting || signal.aborted) return;
      plainAnswer ??= response.textContent;
      record.clarification=clarification;
      paintClarification(response,record,true);
      status(clarification.question);
    }
    function completeTiming() {
      if (record.timing) return;
      record.timing = {
        total: (stoppedAt ?? performance.now()) - startedAt,
        ...(planEndedAt === undefined ? {} : { plan: planEndedAt - startedAt, kind }),
      };
      response.querySelector(".home-ask-native-live")?.remove();
      paintNativeProgress(response,record.nativeProgress);
      paintDraftFiles(response,record.drafts);
      showTiming(response, record.timing);
      if (signal.aborted || !focusWeatherAnswer(response)) bottom();
    }
    pendingReply = { response, record, completeTiming };
    startMobileTurn(question);
    status("Looking…");
    try {
      const access=shortcut?.action==="connect" ? {name:shortcut.argument ?? ""} : agentAccessIntent(question);
      if(access){
        response.textContent="Agent keys are managed in the private setup panel, not in chat.";
        const launch=node("button","home-ask-result-link","Agent access");
        launch.type="button";launch.onclick=()=>agentAccess.open(access.name);
        response.append(launch);agentAccess.open(access.name);
        status("Agent access");
        return;
      }
      if(waiting?.reason==="estimate" && /^(?:no|no thanks|stick to measurements|measurements only)[.!]?$/i.test(question)) {
        response.textContent="I’ll stick to station measurements.";
        status(response.textContent);
        return;
      }
      const reference = askReferenceDate(question, live.today);
      if (reference) {
        if (reference.error) response.textContent = "Give me a full date, like Jan 7, 2024.";
        else if (reference.date && reference.date > live.today) response.textContent = "I can’t use a future date as the reference for past weather.";
        else {
          currentChat.referenceDate = reference.date;
          previous = null;
          response.textContent = reference.date ? "Using " + reference.date + " as today for this chat." : "Using the real date again.";
        }
        status(response.textContent);
        return;
      }
      const appHelp=!waiting && !shortcut ? localAppHelp(question) : null;
      if(appHelp){
        plainAnswer=appHelp;
        record.chatReply=true;
        response.textContent=appHelp;
        status(appHelp);
        return;
      }
      const appIntent=shortcut?.action==="app" ? {view:"app",path:shortcut.command} :
        !waiting && !shortcut ? localAppCard(question,live.today) : null;
      const countFollowup=!appIntent && !waiting && !shortcut ? weatherCountFollowup(question,here.today,priorMessages) : null;
      if(countFollowup?.empty){
        response.textContent="There aren’t any completed days in that period yet.";
        status(response.textContent);
        return;
      }
      const explicitReferenceOnly = Boolean(
        asOf &&
        priorQuestions.length &&
        priorQuestions.every((text) => {
          const command = askReferenceDate(text, live.today);
          return command && !command.error;
        }),
      );
      const streak = !waiting && !shortcut ? exactSnowStreak(question, here.today) : null;
      const direct = appIntent ||
        (streak && (streak.location || homeContext?.()?.place) && streak) ||
        (!dictated && !waiting && validateAskCard(weatherUi?.comparisonCard?.(question), here.today)) ||
        ((!dictated || shortcut?.path || question.startsWith("/")) &&
          automaticAskCard(
            shortcut?.path ?? question,
            { ...here, previous },
            {
              firstQuestion,
              explicitReferenceOnly,
              exact: Boolean(shortcut?.path),
            },
          ));
      const chosenPlace = waiting?.reason === "place" && waiting.choices.find((choice) => choice.toLowerCase() === question.toLowerCase());
      const retry = chosenPlace && retryCandidate && validateAskCard({ ...retryCandidate, location: chosenPlace }, here.today);
      let card = shortcut?.path ? direct : retry || (waiting && !["sky", "marine", "reply"].includes(direct?.view) ? null : direct);
      let viaModel = false,
        proposedWording = null,
        proposedGap = null,
        planTrail,
        verifiedFallback = false;
      if (!card) await loadModelsIfNeeded();
      if (signal.aborted) return;
      const chosenModel = visibleChoice;
      const viewportEdit=wantsViewportEdit(question,recent);
      const needsLiveAnnotation=!viewportEdit && Boolean(asksToAnnotateWeather(question));
      const needsDomEdit=viewportEdit || wantsDomEdit(question);
      const liveChart=Boolean(weatherUi?.hasChart?.());
      // Keep native tools available for Claude's follow-ups and ordinary conversation.
      // Exact local views still take the fast path; a short follow-up is not proof tools are unnecessary.
      const nativeReady = Boolean(nativePlan && chosenModel?.startsWith("host-claude-code:"));
      if (!shortcut && !waiting && chosenModel && (measuredHighComparison(question,here.today) || wantsForecastAdvice(question))) card=null;
      const directResearch = !card && (nativeReady || (!countFollowup && !waiting && (viewportEdit || !askAppControlQuestion(question) && wantsAskWorkflow(question) ||
        Boolean(chosenModel && researchScope && requestsWeatherEvidence(question)))));
      if (!card && countFollowup && !chosenModel) card = countFollowup.card;
      if (!card && chosenModel && !directResearch) {
        viaModel = true;
        response.textContent = "Interpreting with " + modelLabel.textContent + "…";
        status(response.textContent);
        const request = { question, today: here.today, selected: here.selected, previous, recent, allowCloud: true, model: chosenModel };
        const modelPlan=(task,attemptSignal)=>{
          const payload={...task,question:promptQuestion};
          return chosenModel === "session-groq" ? groq.plan(payload,attemptSignal) : plan(payload,attemptSignal);
        };
        const compact = (attempts) =>
          attempts.map(({ card: candidate, ...attempt }) => {
            const info = candidate && describeAskAction(candidate, here.today, here.forecastModel, true);
            return { ...attempt, ...(info ? { summary: info.summary, path: info.path } : {}) };
          });
        const outcome = await runAskPlan(request, {
          modelPlan,
          signal,
          countFollowup,
          onAttempt: (last, attempts, willRetry) => {
            if (last.state === "accepted" && attempts.length === 1) return;
            planTrail = compact(attempts);
            record.action = {
              origin: "AI attempted",
              action: "App search",
              summary: last.state === "verified" ? "Using a verified app query" : "Checking the model’s plan against your request",
              path: "",
              attempts: planTrail,
            };
            showAction(record.action, response);
            paintPlanPreview(mobileAction, record.action);
            mobileAction.hidden = false;
            if (willRetry && ["rejected", "unavailable"].includes(last.state)) {
              response.textContent = last.state === "unavailable" ? "Retrying the connection…" : "Checking the query…";
              showMobileReply(response.textContent);
              status(response.textContent);
            }
          },
        });
        if (signal.aborted) return;
        const result = outcome.result;
        verifiedFallback = outcome.verifiedFallback === true;
        if (outcome.attempts.length > 1 || verifiedFallback || (!result.card && outcome.attempts.length))
          planTrail = compact(outcome.attempts);
        if (outcome.providerFailure && !result.card) {
          response.textContent = outcome.providerFailure;
          showMobileReply(response.textContent);
          status(response.textContent);
          return;
        }
        if (outcome.issue && !result.card && askPlotScopeIssue(question, null, here.today)) {
          response.textContent = "The model didn’t produce a query that matches the full request. See Plan details for what it tried.";
          showMobileReply(response.textContent);
          status(response.textContent);
          return;
        }
        if(outcome.lastError && !result.card && !outcome.issue)throw outcome.lastError;
        if (result.status === "unconfigured") {
          response.textContent = "That model is unavailable. Choose another model or try an exact weather search.";
          showMobileReply(response.textContent);
          void loadModels();
          status(response.textContent);
          return;
        }
        proposedWording = askWording(result) ?? askWording(result.card);
        proposedGap = typeof result.capabilityGap === "string" ? askCapabilityGap({view:"clarify", capabilityGap:result.capabilityGap}) : askCapabilityGap(result.card);
        card = validateAskCard(result.card, here.today);
        const named = namedAskLocation(question);
        if (card && named && !["clarify","app","reply"].includes(card.view)) card = validateAskCard({ ...card, location:named.location, locationDate:named.locationDate }, here.today);
        else if (!countFollowup && card?.location && !groundedAskLocation(card.location,question)) {
          const {location: _unmentioned, locationDate: _placeDate, ...localCard}=card;
          card=validateAskCard(localCard,here.today);
        }

      }
      if (signal.aborted) return;
      if(card?.view==="app"){
        if(!appAction || (viaModel && !authorizesAskAppAction(card.path,question))){
          response.textContent="I didn’t run an app action for that request.";
          status(response.textContent);
          return;
        }
        // Navigation opens the real page controls and must not leave them
        // behind the mobile modal. Preserve this conversation on return.
        const result=await appAction(card.path,{signal,leaveChat:leaveTranscript});
        if(signal.aborted) return;
        plainAnswer=result;
        response.textContent=result;
        record.chatReply=true;
        status(result);
        return;
      }
      // The first planner can recognize a gap without knowing what the
      // other tools can establish. Let the research planner try before filing.
      const clarification = shouldAskClarification(card?.clarification,question,{answered:Boolean(waiting),
        placeKnown:Boolean(homeContext?.()?.place) && !namedAskLocation(question)});
      const ungroundedWeatherReply=viaModel && card?.view==="reply" && requestsWeatherEvidence(question);
      if(card?.view==="reply" && !ungroundedWeatherReply) {
        plainAnswer=card.message;
        record.chatReply=true;
        response.textContent=plainAnswer;
        showMobileReply(plainAnswer);
        status(plainAnswer);
        showClarification(clarification);
        return;
      }
      if (card?.view==="clarify" && clarification) {
        response.textContent=clarification.question;
        showClarification(clarification);
        return;
      }
      const tryResearch = Boolean(chosenModel && researchScope && (card?.view==="clarify" || ungroundedWeatherReply || proposedGap && !card));
      if(nativeReady && (directResearch || card?.view==="workflow" || tryResearch)) {
        response.textContent="Claude Code is working…";
        status(response.textContent);
        kind="steps";
        planEndedAt=performance.now();
        // One native Claude Code session owns the research loop. An older
        // launcher can still use the existing app-orchestrated fallback.
        const nativeSteps=[];
        record.nativeProgress=nativeSteps;
        workflow={steps:[],sources:[],native:nativeSteps};
        record.action={origin:"AI used tools",action:"Research",summary:"Claude Code activity",path:"",workflow,...(planTrail ? {attempts:planTrail} : {})};
        showAction(record.action,response);
        paintPlanPreview(mobileAction,record.action);
        mobileAction.hidden=false;
        const liveSteps=node("ol","home-ask-native-live");
        liveSteps.setAttribute("aria-label","Claude Code research activity");
        response.append(liveSteps);
        let nativeFailure;
        const native=await nativePlan({native:true,question:promptQuestion,today:here.today,recent,point:nativePoint?.(),
          allowCloud:true,model:chosenModel},signal,event=>{
            if(signal.aborted || typeof event.label!=="string" || nativeSteps.length>=64) return;
            const label=cleanAskLanguage(event.label).slice(0,100);
            const detail=typeof event.detail==="string" ? event.detail.slice(0,180) : "";
            nativeSteps.push({label,detail});
            const line=node("li","",label);
            if(detail) line.append(node("code","",detail));
            liveSteps.append(line);
            liveSteps.scrollTop=liveSteps.scrollHeight;
            if(planDialog.open && openResearchPlan===workflow)paintResearchEvidence(workflow);
            save();
            showMobileReply(label);
            status(label); bottom();
          }).catch(error=>{
            signal.throwIfAborted();
            nativeFailure=askFailureReason(error);
            return null;
          });
        signal.throwIfAborted();
        const nativeCharts=(Array.isArray(native?.charts) ? native.charts : []).slice(0,4).map(validateAskChart).filter(Boolean);
        const suggestedView=validateAskCard(native?.card,here.today);
        const nativeView=suggestedView && !askPlotScopeIssue(question,suggestedView,here.today) ? suggestedView : null;
        const nativeMarks=Array.isArray(native?.appliedAnnotations) ? native.appliedAnnotations : [];
        const requiredMark=needsLiveAnnotation ? asksToAnnotateWeather(question)?.effect : null;
        const didMark=nativeMarks.some(mark=>!requiredMark || mark.effect===requiredMark);
        if(native?.status==="native" && Array.isArray(native.drafts))record.drafts=native.drafts.slice(0,2);
        if(native?.status==="native" && typeof native.message==="string" && (!needsLiveAnnotation || didMark) &&
          (!needsDomEdit || (viewportEdit ? native.viewportChanges>0 : native.domChanges>0)) && (!requestsPlot(question) || nativeCharts.length ||
            nativeView && ["search","chart","years"].includes(nativeView.view) || liveChart && native.chartChanges>0)) {
          plainAnswer=cleanAskLanguage(native.message).slice(0,4200);
          response.dataset.layout="research";
          record.chatReply=true;
          record.nativeReply=true;
          paintClaudeConversation(response,plainAnswer);
          showMobileReply(plainAnswer);
          status(plainAnswer);
          let proposed=nativeView;
          if(asOf && proposed) proposed=anchorAskToReference(proposed,asOf);
          const charts=nativeCharts;
          if(didMark && !charts.length){
            const exact=nativeMarks.find(mark=>mark.date)?.date ?? here.selected;
            const card=validateAskCard(exact ? {view:"history",date:exact} : {view:"forecast"},here.today);
            if(card){
              record.card=card;
              record.annotations=nativeMarks;
              record.replayPlace=homeContext?.();
              remember({card,annotations:nativeMarks,replayPlace:record.replayPlace},response);
            }
            return;
          }
          if(charts.length) {
            if(native.chartSource==="archive" || native.chartSource==="mixed"){
              nativeSteps.push({label:native.chartSource==="archive" ? "Chart rendered from PostgreSQL rows" : "Some chart series rendered from PostgreSQL rows"});
            }
            record.presentation={id:globalThis.crypto?.randomUUID?.() ?? "reply-"+Date.now(),charts,...(proposed && !["clarify","reply","workflow"].includes(proposed.view) ? {gridCard:proposed} : {})};
            if(openResearchPresentation(record.presentation,response)){
              rememberResearch(record.presentation,response,true);
              }
            if(dialog.open && large.matches && !planDialog.open) dialog.close();
            return;
          }
          if(proposed && !["clarify","reply","workflow"].includes(proposed.view)) {
            try {
              const result=await openCard(proposed,signal);
              signal.throwIfAborted();
              record.card=result.card;
              record.replayPlace=result.replayPlace;
              remember(result,response);
              previous=result.card;
            } catch(error) {
              signal.throwIfAborted();
              response.append(node("small","home-ask-replay-notice",error instanceof Error ? cleanAskLanguage(error.message) : "The selected weather view couldn’t be opened."));
            }
          }
          return;
        }
        const hadAnswer=native?.status==="native";
        planTrail=[...(planTrail ?? []),{number:(planTrail?.length ?? 0)+1,state:hadAnswer ? "rejected" : "unavailable",
          reason:(hadAnswer ? (needsLiveAnnotation ? "Claude returned without applying the requested mark." : needsDomEdit ? "Claude returned without editing the live tab." : "Claude returned an answer without the requested chart.") :
            nativeFailure ?? "The host did not offer a native tool session.")+" Trying the structured fallback with the same model."}];
        if(workflow && planTrail.length) {
          const last=planTrail.at(-1);
          workflow.native.push({label:"Switching to the structured fallback",detail:last.reason.slice(0,180)});
          record.action.attempts=planTrail;
          if(planDialog.open && openResearchPlan===workflow){
            paintPlanAttempts(planTrail);
            paintResearchEvidence(workflow);
          }
          save();
        }
        showMobileReply("");
      }
      if (directResearch || card?.view === "workflow" || tryResearch) {
        if (!chosenModel || !researchScope) {
          response.textContent = modelState === "off" ? "AI is off." : browserOnly ? "AI is unavailable on this deployment. Exact weather searches still work." : "No AI model is available for this research request.";
          showMobileReply(response.textContent);
          status(response.textContent);
          return;
        }
        const requestedPlace = namedAskLocation(question)?.location ?? groundedAskLocation(card?.location,question) ?? null;
        const scope = viewportEdit ? {prefix:"",label:"the visible tab",today:here.today,
          read:async()=>{throw new Error("A visual overlay does not need weather readings.");}} : await researchScope(requestedPlace,signal);
        signal.throwIfAborted();
        workflow ??= {steps:[],sources:[]};
        workflow.prefix=scope.prefix;
        record.action={origin:"AI translated",action:"Research",summary:viewportEdit ? "Editing the live tab" : "Weather records and public sources",path:"",workflow,...(planTrail ? {attempts:planTrail} : {})};
        showAction(record.action,response);
        paintPlanPreview(mobileAction,record.action);
        mobileAction.hidden=false;
        kind="steps";
        planEndedAt=performance.now();
        response.textContent=viewportEdit ? "Editing the live tab…" : "Planning with " + modelLabel.textContent + "…";
        status(response.textContent);
        const researchSignal=chosenModel?.startsWith("host-claude-code:")
          ? signal : AbortSignal.any([signal,AbortSignal.timeout(240_000)]);
        const progress=({steps,active,running})=>{
          workflow.steps=[...steps];
          workflow.active=running ?? [];
          save();
          if (planDialog.open && openResearchPlan===workflow) paintResearchEvidence(workflow);
          response.textContent=active.length ? "Checking " + active[0] + (active.length>1 ? " and " + (active.length-1) + " more" : "") + "…" :
            "Reviewing " + steps.length + (steps.length===1 ? " result…" : " results…");
          status(response.textContent);
        };
        let workflowFailure;
        const result=await executeAskWorkflow({
            question, today:asOf ?? scope.today,selected:asOf ?? (requestedPlace ? scope.today : here.selected),
            recent,temperatureUnit:readWeatherUnits(profile).temperature,clarified:Boolean(waiting),model:chosenModel,signal:researchSignal,read:scope.read,locate:researchScope,ui:weatherUi,onProgress:progress,
            publicSearch:(query,abort)=>plan({publicSearch:{query}},abort),
            decide:(workflow,abort)=>{
              const payload={...workflow,question:promptQuestion};
              return chosenModel === "session-groq" ? groq.workflow(payload,abort) : plan({workflow:payload},abort);
            },
          }).catch(error=>{
          signal.throwIfAborted();
          if (researchSignal.aborted)
            return { message: "Research timed out. See the steps that finished.", steps: workflow.steps, sources: [] };
          workflowFailure = askFailureReason(error, chosenModel);
          return { message: workflowFailure, steps: workflow.steps, sources: [] };
        });
        signal.throwIfAborted();
        workflow.steps=result.steps;
        workflow.sources=result.sources;
        if(!workflowFailure)workflow.active=[];
        if(workflowFailure) {
          const attempt={number:(planTrail?.length ?? 0)+1,state:"unavailable",reason:workflowFailure};
          record.action.attempts=[...(planTrail ?? []),attempt];
          showAction(record.action,response);
          paintPlanPreview(mobileAction,record.action);
          if(planDialog.open && openResearchPlan===workflow)paintPlanAttempts(record.action.attempts);
        }
        if (planDialog.open && openResearchPlan===workflow) paintResearchEvidence(workflow);
        if (result.stationArchive && record.action) {
          record.action.origin = "AI used tools";
          record.action.summary = "Groq chose the archive queries · computed from station records";
          showAction(record.action,response);
          paintPlanPreview(mobileAction,record.action);
        }
        if (result.comparison && record.action) {
          record.action.summary = "Model chose the comparison · computed from checked forecasts";
          showAction(record.action,response);
          paintPlanPreview(mobileAction,record.action);
        }
        plainAnswer = cleanAskLanguage(result.message);
        if (tryResearch && !result.steps.some(step=>step.status==="found") &&
          /\b(?:not supported|unsupported|not implemented|cannot be answered)\b/i.test(plainAnswer))
          plainAnswer = "I didn’t find a reliable way to measure that with the weather records I can access.";
        paintResearchReply(response,plainAnswer);
        response.dataset.layout="research";
        const charts=(Array.isArray(result.charts) ? result.charts : []).slice(0,4).map(validateAskChart).filter(Boolean);
        if(!charts.length)charts.push(...chartsFromWeatherEvidence(question,
          result.steps.filter(step=>step.status==="found" && step.tile).map(step=>step.tile)));
        if(charts.length && workflowFailure) {
          plainAnswer="Plotted the archive series that finished. The model couldn’t finish its written answer.";
          paintResearchReply(response,plainAnswer);
        }
        if (result.tiles?.length || charts.length || result.detail) {
          record.presentation={
            title:"Weather answer",id:globalThis.crypto?.randomUUID?.() ?? "reply-"+Date.now(),place:scope.label,detail:result.detail,
            charts,
            tiles:(result.tiles ?? []).map(tile=>({ ...tile, ...(tile.location || requestedPlace ? {location:tile.location ?? requestedPlace} : {}) })),
          };
          if(openResearchPresentation(record.presentation,response)) {
            rememberResearch(record.presentation,response,true);
          }
          if(dialog.open && large.matches && !planDialog.open) dialog.close();
        } else {
          const annotations=result.steps.flatMap(step=>step.annotation ? [step.annotation] : []);
          const around=annotations.find(item=>item.date)?.date ?? here.selected;
          if (annotations.length && annotations.every(item=>["grid","cell","date"].includes(item.target))) {
            const anchor = validateAskCard({view:"history",date:around,...(requestedPlace ? {location:requestedPlace} : {})},here.today);
            if (anchor) {
              record.card = anchor;
              record.annotations = annotations;
              remember({ card:anchor, annotations },response);
            }
          }
        }
        previous=null;
        status(plainAnswer);
        showClarification(result.clarification ?? clarification);
        return;
      }
      if (!card || card.view === "clarify") {
        response.textContent = chosenModel
          ? requestsPlot(question) ? "I couldn’t build a chart from that request. Check Plan details for what was tried." : "I couldn’t turn that into a checked weather query. See Plan details for what was tried."
          : modelState === "off" ? (firstQuestion ? "AI is off. Try an exact search like “hourly wind tomorrow.”" : "AI is off. Use an exact query path here, or start a new chat for a built-in search.")
            : modelState === "unavailable" ? "Your saved model is unavailable. Choose another model above Ask."
              : browserOnly ? "AI is unavailable on this deployment. Exact weather searches still work." : "Choose a model for open-ended questions. Exact searches like “hourly wind tomorrow” work without one.";
        status(response.textContent);
        return;
      }
      const issue = askCapabilityIssue(waiting && !shortcut && card.view!=="sky" ? priorQuestions.at(-1) ?? question : shortcut?.path ?? question,card);
      if (issue) {
        // A malformed plan is blocked, not automatically filed as a missing
        // feature when the engine already has the corresponding capability.
        const saved = issue.record && feedback.record(issue.gap);
        response.textContent = issue.message + (saved ? " Saved a feature request." : "");
        status(response.textContent);
        return;
      }
      if (asOf) {
        const anchored = anchorAskToReference(card, asOf);
        if (!anchored || !validateAskCard(anchored, live.today)) {
          response.textContent = "That view can’t use the reference date safely. Try a past-weather search.";
          status(response.textContent);
          return;
        }
        card = anchored;
      }
      record.action = describeAskAction(card, live.today, here.forecastModel, viaModel);
      if(record.action && planTrail){
        record.action.attempts=planTrail;
        if(verifiedFallback)record.action.origin="AI attempted";
      }
      if (asOf && record.action) record.action.summary += " · Reference date " + asOf;
      showMobileReply("");
      showAction(record.action, response);
      if (record.action) {
        paintPlanPreview(mobileAction, record.action);
        mobileAction.hidden = false;
      }
      if (card.view === "search") {
        response.textContent = "Searching weather records…";
        status("Searching: " + (record.action?.summary ?? "weather records"));
      } else {
        response.textContent = "Loading weather…";
        status(response.textContent);
      }
      save();
      kind = record.action?.action === "2 steps" ? "steps" : card.view === "search" ? "search" : "view";
      planEndedAt = performance.now();
      const result = await executeAskCard(card, { open:countFollowup?.replayPlace ?
        (next,abort)=>openCard(next,abort,undefined,countFollowup.replayPlace) : openCard, signal, onStep:(label, date) => {
        response.textContent = "Opening " + label.toLowerCase() + " for " + date + "…";
        status(response.textContent);
      } });
      if (signal.aborted) return;
      response.textContent = cleanAskLanguage((result.resolvedLocation ? result.resolvedLocation + ": " : "") + askViewMessage(result));
      const countWindow=countFollowup?.query ?? exactSnowYearQuery(question,here.today)?.query;
      if(countWindow?.operation==="count" && result.answer?.message) {
        const day = value=>new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}).format(new Date(value+"T00:00:00Z"));
        response.textContent=(countFollowup?.checking ? "Rechecked: " : "")+response.textContent+" "+
          day(countWindow.from)+" to "+day(countWindow.until)+".";
      }
      if (result.answer?.capabilityGap && feedback.record(result.answer.capabilityGap))
        response.textContent += " Saved a feature request.";
      if (viaModel && firstQuestion && !asOf && !result.model?.missing && !/couldn.t (?:load|find|check)|no comparable/i.test(result.answer?.message ?? "")) {
        const id = wordingStore.learn(question, card, proposedWording, { today:here.today, scope:activeKey });
        if (id && record.action) record.action.wordingId = id;
      }
      const {clarification: _clarification,...savedCard}=result.card;
      const executedStats=result.card.view==="search" ? parseWeatherStatistics(result.card.path,here.today) : null;
      if(executedStats?.from && executedStats.until)record.execution={from:executedStats.from,until:executedStats.until};
      if (result.replayPlace) record.replayPlace = result.replayPlace;
      record.card = {
        ...savedCard,
        ...(result.card.source === "auto" && result.model
          ? {
              source: result.model.day?.kind === "station" || result.model.label.startsWith("Station") ? "observed" : "forecast",
            }
          : {}),
      };
      const preview = matchPreview(result.answer?.preview,result.resolvedLocation);
      if (preview) {
        plainAnswer = response.textContent;
        record.preview = preview;
        paintMatchPreview(response,preview);
      }
      remember(result, response);
      if (dialog.open && large.matches && !planDialog.open) dialog.close();
      previous = result.card;
      status("Showing " + askViewLabel(previous));
      showClarification(clarification);
    } catch (error) {
      if (!signal.aborted) {
        response.textContent = error instanceof Error ? cleanAskLanguage(error.message) : "Couldn’t show that view.";
        showMobileReply(response.textContent);
        status(response.textContent);
        revealRejectedReply(response, error?.rejectedReply);
        const followup=shouldAskClarification(error?.askClarification,question,{answered:Boolean(waiting)});
        if(followup && error?.askClarificationRetry) record.clarificationRetry=error.askClarificationRetry;
        showClarification(followup);
      }
    } finally {
      if (!record.timing) {
        if (signal.aborted) response.textContent = "Stopped.";
        record.text = plainAnswer ?? response.firstChild?.textContent ?? response.textContent;
        completeTiming();
      }
      if (chat === currentChat) save();
      if (serial === turn && chat === currentChat && !signal.aborted) endMobileTurn(record.text);
      finish(serial);
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || controller) return;
    if(text==="/"){showSlashCommands();return;}
    slash.hide();
    const dictated=dictation.takeDictation();
    dictation.stop();
    input.value = "";
    resizeComposer();
    if (!large.matches && !askSlashCommand(text)?.example && askSlashCommand(text)?.action!=="help") input.blur();
    void ask(text,{dictated,showConversation:true});
  });
  const dictation = bindWeatherDictation({ input, mic });
  return {
    ask,
    async canInterpretLink(manual = false) {
      await loadModelsIfNeeded();
      // Opening a link is not the same as pressing Ask. Don't send its text
      // to an external provider simply because that model became the default.
      return Boolean(visibleChoice) && (manual || !automaticCloud);
    },
    leaveTranscript,
    focusModel: () => model.focus(),
    interpretLink: ask,
    async openLink(raw) {
      const card = validateAskCard(raw, context().today);
      if (!card) {
        status("That weather view isn’t available.");
        return;
      }
      const { signal, serial } = begin();
      try {
        const result = await openCard(card, signal);
        if (!signal.aborted) previous = result.card;
      } catch (error) {
        if (!signal.aborted) status(error instanceof Error ? error.message : "Couldn’t open that weather view.");
      } finally {
        finish(serial);
      }
    },
    prefill(text) {
      input.value = text;
      resizeComposer();
      input.focus();
    },
    dismiss() {
      cancel();
      setSelected(null);
      clear();
    },
    rebindPlace(key) {
      activeKey = key;
      if (chat) { chat.place = key; save(); }
    },
    placeChanged(key) {
      if (key === activeKey) return;
      cancel();
      activeKey = key;
      chat = null;
      resetButton.hidden = true;
      previous = null;
      setSelected(null);
      snapshots.clear();
      clearTranscript();
      clearMobileTurn();
      clearClarificationControls();
      toggleSaved(false);
      status("");
      clear();
      const linked = addressChat && store.byId(addressChat);
      addressChat = null;
      if (linked) resume(linked, false);
      else writeChatAddress(null);
      bottom();
    },
  };
}
