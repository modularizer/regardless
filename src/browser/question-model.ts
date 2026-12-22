/** A browser-only question interpreter. Secrets and prompts are never stored in browser data. */
import type { ParserRequest } from "../answer-tools/history-plan-platform.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { groqPlannerWire, groqDecisionOutput } from "../../public/groq-planner-format.js";

import { cloudflareAskEndpoint, cloudflareAskLabel, cloudflareAskReady, interpretCloudflareQuestion } from "./cloudflare-question-model.js";

import { publishedGeminiKey, geminiDefaultModel, interpretGeminiQuestion } from "./gemini-question-model.js";

const groqURL = "https://api.groq.com/openai/v1/chat/completions";
export const groqModel = "openai/gpt-oss-20b";
type RemoteConfig = { kind: "remote"; id: string; url: string; model: string; key: string }
  | { kind: "cloudflare"; id: "browser-cloudflare"; url: string; model: string };
type Config = { kind: "device" } | { kind: "gemini" } | RemoteConfig;
type PromptSession = {
  prompt(text: string, options: { responseConstraint: object; signal: AbortSignal }): Promise<string>;
  destroy(): void;
};
type NativeModel = {
  availability(): Promise<"unavailable" | "downloadable" | "downloading" | "available">;
  create(options: { initialPrompts: { role: "system"; content: string }[] }): Promise<PromptSession>;
};
const nativeModel = () => (globalThis as typeof globalThis & { LanguageModel?: NativeModel }).LanguageModel;
let config: Config | undefined;
let busy = false;
const connected = new Map<string,RemoteConfig>();
let sameOriginProbe: Promise<void> | undefined;
let probedAt=0;
const record = (x: unknown): Record<string, unknown> => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x)) : {};

class BrowserModelError extends Error {
  readonly code = "ask_browser_model";
  constructor(readonly status: number, message: string) { super(message); }
}

async function responseFailure(response: Response) {
  // Read only a bounded error code; never surface provider diagnostics or credentials.
  if (response.status === 400 && response.body) {
    const data = await boundedBytes(response.body, 8_192).then(
      (bytes) => { try { return record(JSON.parse(new TextDecoder().decode(bytes))); } catch { return {}; } },
      () => ({}),
    );
    if (["json_validate_failed","tool_use_failed"].includes(String(record(record(data).error).code)))
      return new BrowserModelError(422, "The provider returned an invalid structured answer.");
  } else {
    await response.body?.cancel().catch(() => undefined);
  }
  return new BrowserModelError(response.status >= 400 && response.status < 600 ? response.status : 503,
    "The selected model could not complete the request.");
}

function modelChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("regardless-browser-model-change"));
}

async function discoverCloudflare() {
  if (typeof window === "undefined" || connected.has("browser-cloudflare")) return;
  if (!sameOriginProbe && Date.now() - probedAt > 30_000) {
    probedAt=Date.now();
    const url=cloudflareAskEndpoint();
    sameOriginProbe=(async()=>{
      try {
        if(await cloudflareAskReady(url,AbortSignal.timeout(1500)) && !connected.has("browser-cloudflare")) {
          const option={kind:"cloudflare",id:"browser-cloudflare",url,model:cloudflareAskLabel} as const;
          connected.set(option.id,option);
          config ??= option;
        }
      } catch { /* An undeployed Worker isn't a selectable model. */ }
    })().finally(()=>{sameOriginProbe=undefined;});
  }
  await sameOriginProbe;
}
export async function availableBrowserAskModels() {
  const [available] = await Promise.all([nativeModel()?.availability().catch(() => "unavailable"),discoverCloudflare()]);
  return [
    ...(available === "available" ? [{ id: "browser-device", label: "On-device model" }] : []),
    ...(publishedGeminiKey ? [{ id: "browser-gemini", label: geminiDefaultModel }] : []),
    ...[...connected.values()].map(option=>({id:option.id,label:option.model})),
  ];
}
export async function connectBrowserCloudflare(raw:string,signal:AbortSignal) {
  const url=cloudflareAskEndpoint(raw);
  if(!await cloudflareAskReady(url,signal))throw new Error("The Cloudflare weather Worker isn’t ready.");
  signal.throwIfAborted();
  const option={kind:"cloudflare",id:"browser-cloudflare",url,model:cloudflareAskLabel} as const;
  config=option;
  connected.set(option.id,option);
  modelChanged();
  return "Cloudflare Workers AI selected for this tab.";
}
export function configureBrowserModel(input: {
  provider: "off" | "device" | "groq" | "custom"; endpoint?: string; model?: string; key?: string;
}) {
  if (input.provider === "off") { config = undefined; connected.clear(); probedAt=Date.now(); modelChanged(); return "No model connected."; }
  if (input.provider === "device") {
    if (!nativeModel()) throw new Error("This browser does not have an on-device language model.");
    config = { kind: "device" };
    modelChanged();
    return "On-device model selected.";
  }
  const url = new URL(input.provider === "groq" ? groqURL : input.endpoint?.trim() ?? "");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
    || url.username || url.password || url.search || url.hash || !url.pathname.endsWith("/chat/completions"))
    throw new Error("Use an HTTPS chat/completions endpoint, or an HTTP loopback endpoint.");
  const model = input.model?.trim() || (input.provider === "groq" ? groqModel : "");
  if (!/^[\w./:-]{1,128}$/.test(model)) throw new Error("Enter the provider’s model ID.");
  const key = input.key?.trim() ?? "";
  if ((input.provider === "groq" && !key) || key.length > 512 || /[^!-~]/.test(key))
    throw new Error("Enter a valid API key for this provider.");
  const id = input.provider === "groq" ? "browser-groq" : "browser-remote:" + crypto.randomUUID();
  config = { kind: "remote", id, url: url.href, model, key };
  connected.set(id,config);
  modelChanged();
  return (input.provider === "groq" ? "Groq" : url.hostname) + " selected for this tab.";
}

export const browserModelConfigured = () => config !== undefined;

export async function prepareDeviceModel() {
  const api = nativeModel();
  if (!api || (await api.availability()) === "unavailable") throw new Error("On-device AI is unavailable on this browser or device.");
  const session = await api.create({ initialPrompts: [] });
  session.destroy();
}

export async function interpretBrowserQuestion(input: ParserRequest, transport: typeof fetch = fetch, requested?: string, cancellation?: AbortSignal): Promise<unknown> {
  const selected: Config | undefined = requested === undefined ? config
    : requested === "browser-device" ? { kind: "device" }
    : requested === "browser-gemini" && publishedGeminiKey ? { kind: "gemini" }
    : connected.get(requested);
  if (!selected) throw new BrowserModelError(404, "No browser model selected.");
  // Research may legitimately require several serial decisions. Never
  // manufacture an upstream 429 from this browser's own in-flight guard.
  if (busy) throw new BrowserModelError(409, "Another browser model request is still running.");
  busy = true;
  const timeout = AbortSignal.timeout(selected.kind === "remote" && selected.id === "browser-groq" ? 30_000 : 18_000);
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
  let output: unknown;
  try {
    signal.throwIfAborted();
    if (selected.kind === "gemini")
      return await interpretGeminiQuestion(input,{key:publishedGeminiKey,signal,transport});
    if (selected.kind === "cloudflare")
      return await interpretCloudflareQuestion(input,selected.url,signal,transport);
    if (selected.kind === "device") {
      const api = nativeModel();
      if (!api || await api.availability() !== "available")
        throw new Error("Set up the on-device model from the AI menu first.");
      const session = await api.create({ initialPrompts: [{ role: "system", content: input.instructions }] });
      try { output = await session.prompt(JSON.stringify(input.input), { responseConstraint: input.schema, signal }); }
      finally { session.destroy(); }
    } else {
      const examples = input.name === "past_weather_intent" ? [
        'Example input: {"question":"What did the thermometer say last Monday?","today":"2025-02-05"}',
        'Example output: {"kind":"search","date":"2025-02-03","metric":"temperature_2m","sourceKind":"any","startHour":null,"endHour":null,"valueChecks":[]}',
        'Example input: {"question":"How much rain did we get?","today":"2025-02-05"}',
        'Example output: {"kind":"date","date":null,"metric":null,"sourceKind":null,"startHour":null,"endHour":null,"valueChecks":[]}',
        'The first example has enough information. Only choose kind date when the day is missing.',
      ].join("\n") : "";
      const onGroq=selected.url===groqURL;
      const gptOss=onGroq && /^openai\/gpt-oss-(?:20b|120b)$/.test(selected.model);
      const workflow=input.name==="weather_workflow_decision";
      const instructions=onGroq && workflow ? input.instructions
        : input.instructions + "\nReturn only a JSON object matching this schema: " + JSON.stringify(input.schema) + "\n" + examples;
      const wire=onGroq ? groqPlannerWire({...input,instructions},gptOss) : {
        response_format:{type:"json_schema",json_schema:{name:input.name,strict:true,schema:input.schema}},
        messages:[{role:"system",content:instructions},{role:"user",content:JSON.stringify(input.input)}],
      };
      const response = await transport(selected.url, {
        method: "POST", credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal,
        headers: { "Content-Type": "application/json", ...(selected.key ? { Authorization: "Bearer " + selected.key } : {}) },
        body: JSON.stringify({
          model: selected.model, temperature: 0, max_completion_tokens: selected.url === groqURL ? 1536 : 768, stream: false,
          ...(gptOss ? {reasoning_effort:"low",include_reasoning:false} : {}),...wire,
        }),
      });
      if (!response.ok) throw await responseFailure(response);
      if (!response.body) throw new BrowserModelError(503, "The selected model returned no response.");
      const parsed = record(JSON.parse(new TextDecoder().decode(await boundedBytes(response.body, 32_768))));
      const choice = Array.isArray(parsed.choices) ? record(parsed.choices[0]) : {};
      output=groqDecisionOutput(choice,"tools" in wire ? wire.tools : undefined,wire.response_format,record(input.input).today);
    }
    signal.throwIfAborted();
    if (typeof output !== "string" || output.length > (input.name==="weather_workflow_decision" ? 8_192 : 4_096))
      throw new BrowserModelError(422, "The interpreter output was not valid bounded JSON.");
    return JSON.parse(output);
  } catch (error) {
    cancellation?.throwIfAborted();
    if (timeout.aborted) throw new BrowserModelError(504, "The selected model took too long to answer.");
    if (error instanceof SyntaxError) throw new BrowserModelError(422, "The selected model returned invalid JSON.");
    if (error instanceof TypeError && selected.kind !== "device")
      throw new BrowserModelError(503, "The browser could not reach the selected model.");
    throw error;
  } finally { busy = false; }
}

