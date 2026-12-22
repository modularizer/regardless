import { groqPlannerWire, groqDecisionOutput } from "./groq-planner-format.js";
import { validAskPrompt } from "./home-ask-language.js";
/** Shared Groq transport. A browser connection stores its key in tab memory only. */
import { homeAskWorkflowInput, validateWorkflowDecision, workflowDecisionIssue } from "./home-ask-workflow-plan.js";
import { homeAskModelInput, validateAskPlanningOutput } from "./home-ask-model-input.js";
import { askCapabilityGap, askWording } from "./home-ask-intent.js";

const base = "https://api.groq.com/openai/v1";
const model = "openai/gpt-oss-20b";
export const groqModelLabel = "gpt-oss-20b · Groq";
export const groqKey = (raw) => {
  const key = typeof raw === "string" ? raw.trim() : "";
  return /^[\x21-\x7e]{8,512}$/.test(key) ? key : null;
};
const sessionChoice = Object.freeze({ id: "session-groq", label: groqModelLabel });
const object = (x) => x && typeof x === "object" && !Array.isArray(x) ? x : {};
async function readJson(response, maxBytes, readError = false) {
  if (response.status === 401 || response.status === 403)
    throw Object.assign(new Error("Groq didn’t accept this API key."), {askStatusCode:response.status});
  if (response.status === 429) throw Object.assign(new Error("Groq’s rate limit was reached. Try again later."), {askStatusCode:429});
  if ((!response.ok && !readError) || !response.body || Number(response.headers.get("content-length")) > maxBytes)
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
  const options = requestOptions(key, signal, 30_000);
  const wire = groqPlannerWire(input);
  const response = await transport(base + "/chat/completions", {
    ...options, method: "POST", headers: { ...options.headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      model, temperature: 0, max_completion_tokens: 1536, stream: false, reasoning_effort: "low",
      include_reasoning:false, ...wire,
    }),
  });
  if(response.status===400){
    const detail=await readJson(response,8_192,true).catch(()=>null);
    const repairable=["json_validate_failed","tool_use_failed"].includes(object(object(detail).error).code);
    throw Object.assign(new Error(repairable ? "Groq didn’t return a valid decision." : "Groq rejected the request."),{askStatusCode:repairable ? 422 : 400, ...(repairable ? {issue:"provider-decision"} : {})});
  }
  const result = object(await readJson(response, 32_768));
  const choice = Array.isArray(result.choices) ? object(result.choices[0]) : {};
  const output=groqDecisionOutput(choice,wire.tools,wire.response_format,input.input.today);
  if (output===null || output.length>(wire.tools ? 8_192 : 4_096))
    throw Object.assign(new Error("Groq didn’t return a valid decision."),{askStatusCode:422,issue:"function-envelope"});
  try { return JSON.parse(output); }
  catch { throw Object.assign(new Error("Groq didn’t return valid JSON."),{askStatusCode:422}); }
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
      if (!config) return { status: "invalid", issue: "workflow-input" };
      if (inFlight) throw new Error("Groq is already answering a question.");
      const request = generation;
      inFlight = true;
      try {
        const output = await requestGroqJSON(config,key,signal,transport);
        if (request !== generation) throw new DOMException("Groq connection changed.", "AbortError");
        const decision = validateWorkflowDecision(output,payload.today,payload.evidence,payload.finishOnly);
        return decision ? { status: "ready", decision } : { status: "invalid", issue: workflowDecisionIssue(output,payload.today,payload.finishOnly) };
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
        const input=homeAskModelInput(question, today, selected, previous, recent, repair);
        const result = await requestGroqJSON(input, key, signal, transport);
        if (request !== generation) throw new DOMException("Groq connection changed.", "AbortError");
        const card = validateAskPlanningOutput(result,input.name,today);
        const wording = askWording(result), capabilityGap = askCapabilityGap(result);
        return card ? { status: "ready", card, ...(wording ? { wording } : {}), ...(capabilityGap ? { capabilityGap } : {}) } : { status: "invalid" };
      } finally { inFlight = false; }
    },
  };
}
