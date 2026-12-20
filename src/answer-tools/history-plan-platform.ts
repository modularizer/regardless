/** Hosted model transport. The browser bundle supplies its own transport, not a hosted route. */
import {
  decodeHostOllamaModelId,
  discoverHostWeatherModels,
  hostOllamaModelId,
  hostWeatherModelConfigured,
  runHostWeatherModel,
  selectedModel,
} from "./host-weather-model.js";
import { groqKey, groqModelLabel, requestGroqJSON } from "../../public/home-ask-groq.js";
export { hostWeatherModelEnabled } from "./host-weather-model.js";
const plainRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
const openAIModel = "gpt-6-luna";
const endpoint = "https://api.openai.com/v1/responses";
let rollingDay = 0,
  rollingMinute = 0,
  perDay = 0,
  perMinute = 0;
function reserveCall(now = Date.now()) {
  const day = Math.floor(now / 86_400_000),
    minute = Math.floor(now / 60_000);
  if (day !== rollingDay) {
    rollingDay = day;
    perDay = 0;
  }
  if (minute !== rollingMinute) {
    rollingMinute = minute;
    perMinute = 0;
  }
  if (perDay >= 120 || perMinute >= 12) return false;
  perDay++;
  perMinute++;
  return true;
}
async function boundedJson(response: Response) {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > 32_768)
    throw new Error("Interpreter response unavailable.");
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let count = 0,
    result = "";
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      count += item.value.byteLength;
      if (count > 32_768) throw new Error("Interpreter response exceeded its limit.");
      result += decoder.decode(item.value, { stream: true });
    }
    return JSON.parse(result + decoder.decode());
  } finally {
    await reader.cancel();
  }
}
export interface ParserRequest {
  name: "past_weather_intent" | "weather_observation_draft" | "weather_card_intent" | "weather_workflow_decision";
  schema: object;
  instructions: string;
  input: { question: string; today?: string };
}
/** Both opt-in question modes share the same API destination and process budget. */
export async function runPrivateQuestionParser(config: ParserRequest, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const key = process.env.REGARDLESS_SEARCH_OPENAI_KEY?.trim();
  if (!key) return undefined;
  if (!reserveCall()) throw new Error("Question interpreter budget exhausted.");
  const response = await fetchImpl(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(7000),
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: openAIModel,
      reasoning: { effort: "none" },
      store: false,
      max_output_tokens: config.name === "weather_workflow_decision" ? 1000 : 160,
      instructions: config.instructions,
      input: JSON.stringify(config.input),
      text: { format: { type: "json_schema", name: config.name, strict: true, schema: config.schema } },
    }),
  });
  const payload = plainRecord(await boundedJson(response));
  if (payload.status !== "completed" || !Array.isArray(payload.output)) throw new Error("Interpreter did not complete.");
  const content = payload.output
    .flatMap((x) => {
      const node = plainRecord(x);
      return node.type === "message" && node.role === "assistant" && Array.isArray(node.content) ? node.content : [];
    })
    .map(plainRecord)
    .filter((x) => x.type === "output_text");
  if (
    content.length !== 1 ||
    typeof content[0]?.text !== "string" ||
    content[0].text.length > (config.name === "weather_workflow_decision" ? 4096 : 1024)
  )
    throw new Error("Invalid interpreter output.");
  return JSON.parse(content[0].text);
}

export function selectHistoryInterpreter(allowCloud: boolean, transport?: typeof fetch) {
  if (hostWeatherModelConfigured())
    return (config: ParserRequest) =>
      runHostWeatherModel(
        {
          name: config.name,
          question: config.input.question,
          today: config.input.today ?? "",
          schema: config.schema,
          instructions: config.instructions,
          workflow: config.name === "weather_workflow_decision",
        },
        transport,
      );
  if (allowCloud && process.env.REGARDLESS_SEARCH_OPENAI_KEY?.trim())
    return (config: ParserRequest) => runPrivateQuestionParser(config, transport);
  return null;
}

let groqStarts: number[] = [];
let groqActive = 0;
function hostedGroqKey() {
  return groqKey(process.env.REGARDLESS_GROQ_API_KEY || process.env.GROQ_API_KEY);
}
async function runHostedGroq(config: ParserRequest) {
  const key = hostedGroqKey();
  if (!key) return undefined;
  const now = Date.now();
  groqStarts = groqStarts.filter((time) => time > now - 86_400_000);
  if (groqActive >= 2 || groqStarts.length >= 100 || groqStarts.filter((time) => time > now - 60_000).length >= 8)
    throw new Error("Groq request limit reached. Try again later.");
  groqStarts.push(now);
  groqActive++;
  try {
    return await requestGroqJSON(config, key);
  } finally {
    groqActive--;
  }
}

export async function homeAskModels(transport?: typeof fetch) {
  const configured = selectedModel();
  const local = await discoverHostWeatherModels(transport);
  const models = [
    ...local.map((name) => ({ id: hostOllamaModelId(name), label: name + " · Ollama", local: true })),
    ...(hostedGroqKey() ? [{ id: "host-groq", label: groqModelLabel }] : []),
    ...(process.env.REGARDLESS_SEARCH_OPENAI_KEY?.trim() ? [{ id: "host-openai", label: openAIModel }] : []),
  ];
  const candidate = configured && local.includes(configured) ? configured : local[0];
  return { models, preferred: candidate ? hostOllamaModelId(candidate) : undefined };
}

/** Standard users get only Ollama and Groq. Host subscription and paid API models need a superuser. */
export function allowedAskModels<T extends { id: string }>(models: readonly T[], superuser: boolean): T[] {
  return models.filter((model) => {
    if (model.id.startsWith("host-ollama") || model.id === "host-groq") return true;
    return superuser && (model.id === "host-openai" || model.id.startsWith("host-claude-code") || model.id.startsWith("host-codex-cli"));
  });
}

export function selectHomeAskInterpreter(model: unknown, cancellation?: AbortSignal) {
  if (model === "host-groq" && hostedGroqKey()) return runHostedGroq;
  const local = model === "host-ollama" ? selectedModel() : decodeHostOllamaModelId(model);
  if (local)
    return (config: ParserRequest) =>
      runHostWeatherModel(
        {
          name: config.name,
          question: config.input.question,
          today: config.input.today ?? "",
          schema: config.schema,
          instructions: config.instructions,
          workflow: config.name === "weather_workflow_decision",
        },
        undefined,
        local,
        cancellation,
      );
  if (model === "host-openai" && process.env.REGARDLESS_SEARCH_OPENAI_KEY?.trim())
    return (config: ParserRequest) => runPrivateQuestionParser(config);
  return null;
}
