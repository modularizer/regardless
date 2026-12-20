/** Loopback Ollama discovery and bounded private inference. Never start a daemon or pull a model here. */
import { request } from "node:http";
import { qwenPrompt } from "./local-qwen-planner.js";
import { readOllamaCloudDisabled, type OllamaPolicyRoute } from "../../scripts/ollama-policy.mjs";

const root = () => (process.env.REGARDLESS_MANAGED_OLLAMA === "1" ? "http://127.0.0.1:18434" : "http://127.0.0.1:11434");
const preflightTimeoutMs = 5_000;
const standardInferenceMs = 45_000, workflowInferenceMs = 80_000;
export class LocalInterpreterError extends Error {
  constructor(message:string) { super(message); this.name="LocalInterpreterError"; }
}
const claimsPerMinute = 12;
const simultaneousClaims = 2;
type Route = OllamaPolicyRoute | "/api/tags" | "/api/show" | "/api/chat";
const discoveryTimeoutMs = 2_500;
const maxDiscovered = 8;
const plannerPrefix = "host-ollama:";
const verifiedAliasNames = new Set<string>();
const validModel = /^(?:[A-Za-z0-9][A-Za-z0-9_-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?$/;
interface PlannerInput {
  name?: string;
  instructions: string;
  workflow?: boolean;
  schema: object;
  question: string;
  today: string;
}

export function hostWeatherModelConfigured(): boolean {
  return Boolean(process.env.REGARDLESS_HOST_OLLAMA_MODEL?.trim());
}

function localName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length <= 100 &&
    validModel.test(name) &&
    !/(?:^|[:/._-])(?:cloud|remote)(?:$|[:/._-])/i.test(name)
  );
}
function qwenName(name: string): boolean {
  const basename = name.split("/").at(-1) ?? "";
  return (
    /^qwen(?:[23][\w.-]*|-[\w.-]+)?(?::|$)/i.test(basename) &&
    !/(?:^|[:/._-])(?:embed(?:ding)?|rerank(?:er)?)(?:$|[:/._-])/i.test(basename)
  );
}
export function selectedModel(): string | undefined {
  const name = process.env.REGARDLESS_HOST_OLLAMA_MODEL?.trim();
  return localName(name) ? name : undefined;
}

export function hostOllamaModelId(name: string): string {
  return plannerPrefix + name;
}
export function decodeHostOllamaModelId(id: unknown): string | undefined {
  if (typeof id !== "string" || !id.startsWith(plannerPrefix)) return undefined;
  const name = id.slice(plannerPrefix.length);
  return localName(name) && (qwenName(name) || name === selectedModel() || verifiedAliasNames.has(name)) ? name : undefined;
}

/** A host setting is present and syntactically supported; availability is checked per call. */
export function hostWeatherModelEnabled(): boolean {
  return selectedModel() !== undefined;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};

function directJson(route: Route, input: string | undefined, signal: AbortSignal, maxBytes: number): Promise<unknown> {
  // A fresh direct HTTP socket avoids any ambient fetch proxy/dispatcher and never follows redirects.
  return new Promise((resolve, reject) => {
    const req = request(
      root() + route,
      {
        agent: false,
        signal,
        method: input === undefined ? "GET" : "POST",
        ...(input === undefined
          ? {}
          : { headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(input) } }),
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.destroy();
          reject(Object.assign(new Error("Ollama " + route + " returned HTTP " + response.statusCode + "."), { status: response.statusCode }));
          return;
        }
        if (Number(response.headers["content-length"]) > maxBytes) {
          response.destroy();
          reject(new Error("Local interpreter response exceeded its limit."));
          return;
        }
        const parts: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size <= maxBytes) parts.push(chunk);
          else response.destroy(new Error("Local interpreter response exceeded its limit."));
        });
        response.on("error", reject);
        response.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(parts).toString("utf8")));
          } catch {
            reject(new Error("Invalid local interpreter JSON."));
          }
        });
      },
    );
    req.on("error", reject);
    req.end(input);
  });
}

/** Injected fetch is a test seam only; the live path always uses the direct loopback socket. */
async function fixtureJson(
  transport: typeof fetch,
  route: Route,
  input: string | undefined,
  signal: AbortSignal,
  maxBytes: number,
): Promise<unknown> {
  const response = await transport(root() + route, {
    signal,
    redirect: "error",
    ...(input === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: input,
        }),
  });
  if (!response.ok)
    throw Object.assign(new Error("Ollama " + route + " returned HTTP " + response.status + "."), { status: response.status });
  if (!response.body || Number(response.headers.get("content-length")) > maxBytes)
    throw new Error("Local interpreter response unavailable.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0,
    text = "";
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return JSON.parse(text + decoder.decode());
      size += next.value.byteLength;
      if (size > maxBytes) throw new Error("Local interpreter response exceeded its limit.");
      text += decoder.decode(next.value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

function reader(signal: AbortSignal, transport?: typeof fetch) {
  return (route: Route, body: object | undefined, limit: number) => {
    const content = body === undefined ? undefined : JSON.stringify(body);
    return transport ? fixtureJson(transport, route, content, signal, limit) : directJson(route, content, signal, limit);
  };
}
type OllamaRead = ReturnType<typeof reader>;

async function requireCloudDisabled(read: OllamaRead) {
  // A missing or cloud-enabled policy never grants permission to send prompts.
  if (!(await readOllamaCloudDisabled((route) => read(route, undefined, 4_096))))
    throw new Error("The local interpreter requires Ollama cloud features to be disabled.");
}
function installedLocalModel(info: Record<string, unknown>, requireQwen: boolean): boolean {
  if (info.remote_model || info.remote_host || info.remoteModel || info.remoteHost) return false;
  const architecture = record(info.model_info)["general.architecture"];
  return (
    typeof architecture === "string" &&
    architecture.length > 0 &&
    (!requireQwen || /^qwen[a-z0-9._-]*$/i.test(architecture)) &&
    (info.capabilities === undefined || (Array.isArray(info.capabilities) && info.capabilities.includes("completion")))
  );
}

let discovery: { expires: number; models: Promise<string[]> } | undefined;
async function discover(transport?: typeof fetch): Promise<string[]> {
  const read = reader(AbortSignal.timeout(discoveryTimeoutMs), transport);
  const configured = selectedModel();
  const candidates = new Set<string>();
  try {
    await requireCloudDisabled(read);
    if (configured) candidates.add(configured);
    const data = record(await read("/api/tags", undefined, 256_000));
    if (Array.isArray(data.models)) {
      for (const candidate of data.models.slice(0, 160) as unknown[]) {
        const entry = record(candidate);
        const name = entry.model ?? entry.name;
        const family = record(entry.details).family;
        if (
          localName(name) &&
          (qwenName(name) || (typeof family === "string" && /^qwen[a-z0-9._-]*$/i.test(family))) &&
          !entry.remote_model &&
          !entry.remote_host &&
          !entry.remoteModel &&
          !entry.remoteHost
        )
          candidates.add(name);
        if (candidates.size >= maxDiscovered) break;
      }
    }
  } catch {
    // With a verified local policy, an explicit owner-selected model may still be checked
    // through /api/show when listing is unavailable. No daemon/policy -> no candidates.
    if (!candidates.size) return [];
  }
  const verified = await Promise.all(
    [...candidates].map(async (name) => {
      try {
        return installedLocalModel(record(await read("/api/show", { model: name }, 256_000)), name !== configured) ? name : null;
      } catch {
        return null;
      }
    }),
  );
  return verified.filter((name): name is string => name !== null);
}

/** Find already-installed chat models. Reloading the picker does not query or download a cloud model. */
export async function discoverHostWeatherModels(transport?: typeof fetch): Promise<string[]> {
  if (transport) return discover(transport);
  const now = Date.now();
  if (!discovery || discovery.expires <= now) discovery = { expires: now + 10_000, models: discover() };
  const models = await discovery.models;
  verifiedAliasNames.clear();
  for (const name of models) verifiedAliasNames.add(name);
  return [...models];
}

const recent: number[] = [];
let inFlight = 0;

export async function runHostWeatherModel(
  input: PlannerInput,
  transport?: typeof fetch,
  requestedModel?: string,
  cancellation?: AbortSignal,
): Promise<unknown> {
  const configured = selectedModel();
  const model = requestedModel ?? configured;
  if (!localName(model) || (model !== configured && !qwenName(model) && !verifiedAliasNames.has(model)))
    throw new LocalInterpreterError("No supported local Ollama model is configured.");
  const now = Date.now();
  while (recent.length && recent[0]! <= now - 60_000) recent.shift();
  if (inFlight >= simultaneousClaims || recent.length >= claimsPerMinute) throw new LocalInterpreterError("Ollama is busy. Try again after the current local requests finish.");
  recent.push(now);
  inFlight++;
  const deadline=(ms:number)=>cancellation ?
    AbortSignal.any([cancellation,AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  try {
    const preflight=deadline(preflightTimeoutMs);
    const probe=reader(preflight,transport);
    try {
      await requireCloudDisabled(probe);
      const info = record(await probe("/api/show", { model }, 256_000));
      if (!installedLocalModel(info, model !== configured))
        throw new LocalInterpreterError("The interpreter is not an installed local chat model.");
    } catch(error) {
      if(error instanceof LocalInterpreterError) throw error;
      if(preflight.aborted || (error as NodeJS.ErrnoException)?.code==="ECONNREFUSED")
        throw new LocalInterpreterError("Could not reach the local Ollama daemon.");
      if((error as {status?:number})?.status===404)
        throw new LocalInterpreterError("The selected model is not installed in local Ollama.");
      throw new LocalInterpreterError("Could not verify that local Ollama cloud features are disabled.");
    }
    const adapted=qwenName(model) ? qwenPrompt(input.name,input.schema) : null;
    const signal=deadline(input.workflow ? workflowInferenceMs : standardInferenceMs);
    const read=reader(signal,transport);
    let result:Record<string,unknown>;
    let userContent=JSON.stringify({question:input.question,today:input.today});
    // Workflow input is already a JSON envelope, including today's date and tool evidence.
    if (input.workflow) {
      try {
        const value=record(JSON.parse(input.question));
        if (typeof value.question==="string" && Array.isArray(value.evidence)) userContent=JSON.stringify(value);
      } catch { /* keep the safe ordinary question envelope */ }
    }
    try {
      result=record(await read("/api/chat", {
        model,
        stream:false,
        think:false,
        keep_alive:"5m",
        format:adapted?.schema ?? input.schema,
        options:{temperature:0,num_ctx:input.workflow ? 8192 : 4096,num_predict:input.workflow ? 1200 : 448},
        messages:[
          {role:"system",content:adapted?.instructions ?? input.instructions},
          {role:"user",content:userContent},
        ],
      },32_768));
    } catch(error) {
      if(signal.aborted) throw new LocalInterpreterError(cancellation?.aborted ?
        "The local Ollama request was cancelled." : "Ollama timed out while loading or answering with the selected model.");
      if((error as {status?:number})?.status===404)
        throw new LocalInterpreterError("The selected model is not installed in local Ollama.");
      throw new LocalInterpreterError("Ollama couldn’t run the selected model. Check the local Ollama logs for details.");
    }
    const message=record(result.message);
    const limited=result.done_reason==="length";
    if(result.done!==true || (result.done_reason != null && result.done_reason!=="stop" && !limited) ||
      message.role!=="assistant" ||
      (message.tool_calls!==undefined && (!Array.isArray(message.tool_calls)||message.tool_calls.length!==0)) ||
      typeof message.content!=="string" || message.content.length>(input.workflow ? 8192 : 4096))
      throw new LocalInterpreterError("The selected Ollama model did not return a complete structured answer.");
    // Ollama normally supplies plain JSON. Older chat templates can wrap it in one code fence.
    const content=message.content.trim();
    const json=/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(content)?.[1] ?? content;
    try {return JSON.parse(json);}
    catch {
      if (input.workflow) return null; // Plan layer can request one bounded repair from this same local model.
      throw new LocalInterpreterError(limited ? "The selected Ollama model ran out of answer space." :
        "The selected Ollama model returned incomplete or invalid JSON.");
    }
  } finally {
    inFlight--;
  }
}
