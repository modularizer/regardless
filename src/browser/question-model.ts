/** A browser-only question interpreter. Secrets and prompts are never stored in browser data. */
import type { ParserRequest } from "../answer-tools/history-plan-platform.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { groqPlannerFormat } from "../../public/groq-planner-format.js";

const groqURL = "https://api.groq.com/openai/v1/chat/completions";
export const groqModel = "openai/gpt-oss-20b";
type Config = { kind: "device" } | { kind: "remote"; id: string; url: string; model: string; key: string };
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
let calls: number[] = [];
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
    if (record(record(data).error).code === "json_validate_failed")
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

export async function availableBrowserAskModels() {
  const available = await nativeModel()?.availability().catch(() => "unavailable");
  return [
    ...(available === "available" ? [{ id: "browser-device", label: "On-device model" }] : []),
    ...(config?.kind === "remote" ? [{ id: config.id, label: config.model }] : []),
  ];
}

export function configureBrowserModel(input: {
  provider: "off" | "device" | "groq" | "custom"; endpoint?: string; model?: string; key?: string;
}) {
  if (input.provider === "off") { config = undefined; modelChanged(); return "No model connected."; }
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
    : config?.kind === "remote" && requested === config.id ? config : undefined;
  if (!selected) throw new BrowserModelError(404, "No browser model selected.");
  const now = Date.now();
  calls = calls.filter(time => time + 60_000 > now);
  if (busy || calls.length >= 8) throw new BrowserModelError(429, "The question interpreter is busy.");
  calls.push(now);
  busy = true;
  const timeout = AbortSignal.timeout(18_000);
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
  let output: unknown;
  try {
    signal.throwIfAborted();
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
      const response = await transport(selected.url, {
        method: "POST", credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal,
        headers: { "Content-Type": "application/json", ...(selected.key ? { Authorization: "Bearer " + selected.key } : {}) },
        body: JSON.stringify({
          model: selected.model, temperature: 0, max_completion_tokens: selected.url === groqURL ? 1536 : 768, stream: false,
          ...(selected.url === groqURL && /^openai\/gpt-oss-(?:20b|120b)$/.test(selected.model) ? { reasoning_effort: "low" } : {}),
          response_format: selected.url === groqURL
            ? groqPlannerFormat(input.name, input.schema, /^openai\/gpt-oss-(?:20b|120b)$/.test(selected.model))
            : { type: "json_schema", json_schema: { name: input.name, strict: true, schema: input.schema } },
          messages: [{ role: "system", content: selected.url === groqURL && input.name === "weather_workflow_decision"
            ? input.instructions
            : input.instructions + "\nReturn only a JSON object matching this schema: " + JSON.stringify(input.schema) + "\n" + examples },
            { role: "user", content: JSON.stringify(input.input) }],
        }),
      });
      if (!response.ok) throw await responseFailure(response);
      if (!response.body) throw new BrowserModelError(503, "The selected model returned no response.");
      const parsed = record(JSON.parse(new TextDecoder().decode(await boundedBytes(response.body, 32_768))));
      const choice = Array.isArray(parsed.choices) ? record(parsed.choices[0]) : {};
      const message = record(choice.message);
      if (choice.finish_reason !== "stop" || message.role !== "assistant" || (message.tool_calls != null && (!Array.isArray(message.tool_calls) || message.tool_calls.length > 0)))
        throw new BrowserModelError(422, "The selected model did not finish a plain JSON response.");
      output = message.content;
    }
    signal.throwIfAborted();
    if (typeof output !== "string" || output.length > 4_096)
      throw new BrowserModelError(422, "The interpreter output was not valid bounded JSON.");
    return JSON.parse(output);
  } catch (error) {
    cancellation?.throwIfAborted();
    if (timeout.aborted) throw new BrowserModelError(504, "The selected model took too long to answer.");
    if (error instanceof SyntaxError) throw new BrowserModelError(422, "The selected model returned invalid JSON.");
    if (error instanceof TypeError && selected.kind === "remote")
      throw new BrowserModelError(503, "The browser could not reach the selected model.");
    throw error;
  } finally { busy = false; }
}

