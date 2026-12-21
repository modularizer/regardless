import { groqPlannerFormat } from "./groq-planner-format.js";
import { validAskPrompt } from "./home-ask-language.js";
/** Shared Groq transport. A browser connection stores its key in tab memory only. */
import { homeAskWorkflowInput, validateWorkflowDecision } from "./home-ask-workflow-plan.js";
import { homeAskModelInput } from "./home-ask-model-input.js";
import { askCapabilityGap, askWording, validateAskCard } from "./home-ask-intent.js";

const base = "https://api.groq.com/openai/v1";
const model = "openai/gpt-oss-20b";
export const groqModelLabel = "gpt-oss-20b · Groq";
export const groqKey = (raw) => {
  const key = typeof raw === "string" ? raw.trim() : "";
  return /^[\x21-\x7e]{8,512}$/.test(key) ? key : null;
};
const sessionChoice = Object.freeze({ id: "session-groq", label: groqModelLabel });
const object = (x) => x && typeof x === "object" && !Array.isArray(x) ? x : {};
async function readJson(response, maxBytes) {
  if (response.status === 401 || response.status === 403)
    throw Object.assign(new Error("Groq didn’t accept this API key."), {askStatusCode:response.status});
  if (response.status === 429) throw Object.assign(new Error("Groq’s rate limit was reached. Try again later."), {askStatusCode:429});
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes)
    throw Object.assign(new Error("Groq didn’t return a usable response."), {askStatusCode:response.ok ? 503 : response.status});
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, content = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return JSON.parse(content + decoder.decode());
      bytes += part.value.byteLength;
      if (bytes > maxBytes) throw new Error("Groq’s response was too large.");
      content += decoder.decode(part.value, { stream: true });
    }
  } finally { await reader.cancel(); }
}
function requestOptions(key, signal, timeout) {
  const deadline = AbortSignal.timeout(timeout);
  return {
    credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    headers: { Authorization: "Bearer " + key, Accept: "application/json" },
  };
}
export async function requestGroqJSON(input, key, signal, transport = fetch) {
  const options = requestOptions(key, signal, 12_000);
  const responseFormat = groqPlannerFormat(input.name, input.schema);
  const instructions = responseFormat.type === "json_object"
    ? input.instructions + "\nReturn exactly one JSON object matching this schema: " + JSON.stringify(input.schema)
    : input.instructions;
  const response = await transport(base + "/chat/completions", {
    ...options, method: "POST", headers: { ...options.headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      model, temperature: 0, max_completion_tokens: 1536, stream: false, reasoning_effort: "low",
      response_format: responseFormat,
      messages: [{ role: "system", content: instructions }, { role: "user", content: JSON.stringify(input.input) }],
    }),
  });
  const result = object(await readJson(response, 32_768));
  const choice = Array.isArray(result.choices) ? object(result.choices[0]) : {};
  const message = object(choice.message);
  if (choice.finish_reason !== "stop" || message.role !== "assistant"
    || (message.tool_calls != null && (!Array.isArray(message.tool_calls) || message.tool_calls.length !== 0))
    || typeof message.content !== "string" || message.content.length > 4_096)
    throw new Error("Groq didn’t return a weather view.");
  return JSON.parse(message.content);
}
function validDay(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day;
}
export function createAskGroqConnection(transport = (...args) => fetch(...args), initialKey = null) {
  let key = groqKey(initialKey), generation = 0, inFlight = false;
  return {
    model: () => key ? sessionChoice : null,
    async connect(raw, signal) {
      const checked = groqKey(raw);
      if (!checked) throw new Error("Enter a valid Groq API key.");
      const request = ++generation;
      key = null;
      const response = await transport(base + "/models", requestOptions(checked, signal, 8_000));
      const catalog = object(await readJson(response, 128_000));
      if (!Array.isArray(catalog.data) || !catalog.data.some((entry) => object(entry).id === model))
        throw new Error("This Groq account doesn’t have access to GPT-OSS 20B.");
      signal?.throwIfAborted();
      if (request !== generation) throw new DOMException("Groq connection was replaced.", "AbortError");
      key = checked;
      return sessionChoice;
    },
    disconnect() { key = null; generation++; },
    async workflow(payload, signal) {
      if (!key) return { status: "unconfigured" };
      const config = homeAskWorkflowInput(payload);
      if (!config) return { status: "invalid" };
      if (inFlight) throw new Error("Groq is already answering a question.");
      const request = generation;
      inFlight = true;
      try {
        const output = await requestGroqJSON(config,key,signal,transport);
        if (request !== generation) throw new DOMException("Groq connection changed.", "AbortError");
        const decision = validateWorkflowDecision(output,payload.today,payload.evidence,payload.finishOnly);
        return decision ? { status: "ready", decision } : { status: "invalid" };
      } finally { inFlight = false; }
    },
    async plan(payload, signal) {
      if (!key) return { status: "unconfigured" };
      const { question, today, selected, previous, recent, allowCloud, repair } = object(payload);
      if (allowCloud !== true || !validAskPrompt(question) || !validDay(today) || !validDay(selected))
        return { status: "invalid" };
      if (inFlight) throw new Error("Groq is already answering a question.");
      const request = generation;
      inFlight = true;
      try {
        const result = await requestGroqJSON(homeAskModelInput(question, today, selected, previous, recent, repair), key, signal, transport);
        if (request !== generation) throw new DOMException("Groq connection changed.", "AbortError");
        const card = validateAskCard(result, today);
        const wording = askWording(result), capabilityGap = askCapabilityGap(result);
        return card ? { status: "ready", card, ...(wording ? { wording } : {}), ...(capabilityGap ? { capabilityGap } : {}) } : { status: "invalid" };
      } finally { inFlight = false; }
    },
  };
}
