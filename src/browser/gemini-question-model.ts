/** Stateless Google Gemini transport for the canonical weather planner. */
import type { ParserRequest } from "../answer-tools/history-plan-platform.js";
import { boundedBytes } from "../weather/provider-archive-port.js";

declare const __REGARDLESS_PUBLIC_GEMINI_KEY__: string | undefined;
export const publishedGeminiKey = typeof __REGARDLESS_PUBLIC_GEMINI_KEY__ === "undefined" ? "" : __REGARDLESS_PUBLIC_GEMINI_KEY__;
export const geminiDefaultModel = "gemini-3.5-flash-lite";
const base = "https://generativelanguage.googleapis.com/v1beta/models/";
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const messages: Readonly<Record<number, string>> = {
  400:"Gemini rejected the weather planner request.",
  401:"Gemini did not accept the API key.",
  403:"This Gemini project does not have access to the selected model or free tier.",
  404:"The selected Gemini model is unavailable.",
  422:"Gemini did not return a valid weather decision.",
  429:"Gemini’s rate limit was reached.",
  503:"The app could not reach Gemini.",
  504:"Gemini took too long to answer.",
};

class GeminiPlannerError extends Error {
  readonly code = "ask_browser_model";
  readonly askStatusCode: number;
  constructor(readonly status: number) {
    super(messages[status] ?? messages[503]);
    this.askStatusCode = status;
  }
}

export async function interpretGeminiQuestion(
  request: ParserRequest,
  { key, model = geminiDefaultModel, signal: caller, transport = fetch }:
    { key: string; model?: string; signal?: AbortSignal; transport?: typeof fetch },
): Promise<unknown> {
  caller?.throwIfAborted();
  const credential = key.trim();
  if (!/^[\x21-\x7e]{8,512}$/.test(credential)) throw new GeminiPlannerError(401);
  if (!/^gemini-[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(model) || model.length > 85) throw new GeminiPlannerError(404);
  const workflow = request.name === "weather_workflow_decision";
  const prompt = JSON.stringify(request.input);
  if (prompt.length > 20_000 || request.instructions.length > 20_000) throw new GeminiPlannerError(400);
  const deadline = AbortSignal.timeout(18_000);
  const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
  try {
    // Google returns JSON only; app-side tool and citation validation still gates
    // execution. Avoid the deeply nested workflow schema at the provider.
    const response = await transport(base + encodeURIComponent(model) + ":generateContent", {
      method:"POST", redirect:"error", cache:"no-store", credentials:"omit", referrerPolicy:"no-referrer", signal,
      headers:{"Content-Type":"application/json", "x-goog-api-key":credential},
      body:JSON.stringify({
        systemInstruction:{parts:[{text:request.instructions + "\nReturn only one JSON object."}]},
        contents:[{role:"user",parts:[{text:prompt}]}],
        generationConfig:{
          candidateCount:1, maxOutputTokens:2048, responseMimeType:"application/json",
          ...(workflow ? {} : {responseJsonSchema:request.schema}),
          ...(model === geminiDefaultModel ? {thinkingConfig:{thinkingLevel:"MINIMAL"}} : {}),
        },
      }),
    });
    if (!response.ok) {
      // The raw provider diagnostic can contain private request/account data.
      await response.body?.cancel().catch(() => undefined);
      throw new GeminiPlannerError([400,401,403,404,429].includes(response.status) ? response.status : 503);
    }
    if (!response.body) throw new GeminiPlannerError(422);
    const body = new TextDecoder().decode(await boundedBytes(response.body,32_768).catch(() => {
      signal.throwIfAborted();
      throw new GeminiPlannerError(422);
    }));
    const payload = record(JSON.parse(body));
    const candidate = Array.isArray(payload.candidates) && payload.candidates.length === 1 ? record(payload.candidates[0]) : {};
    const parts = record(candidate.content).parts;
    if (candidate.finishReason !== "STOP" || !Array.isArray(parts) ||
        parts.some(part => Object.hasOwn(record(part),"functionCall"))) throw new GeminiPlannerError(422);
    const visible = parts.map(record).filter(part => part.thought !== true);
    if (visible.some(part => typeof part.text !== "string")) throw new GeminiPlannerError(422);
    const output = visible.map(part => part.text).join("");
    if (!output || output.length > (workflow ? 8_192 : 4_096)) throw new GeminiPlannerError(422);
    const decision: unknown = JSON.parse(output);
    if (!Object.keys(record(decision)).length) throw new GeminiPlannerError(422);
    signal.throwIfAborted();
    return decision;
  } catch (error) {
    caller?.throwIfAborted();
    if (deadline.aborted) throw new GeminiPlannerError(504);
    if (error instanceof SyntaxError) throw new GeminiPlannerError(422);
    if (error instanceof TypeError) throw new GeminiPlannerError(503);
    throw error;
  }
}
