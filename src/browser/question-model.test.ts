import { expect, it, vi } from "vitest";
import { configureBrowserModel, interpretBrowserQuestion } from "./question-model.js";

const input = { name: "weather_card_intent" as const, instructions: "Return one JSON object.", schema: { type: "object" }, input: { question: "Fixture" } };

it("preserves Groq status codes without exposing provider error details", async () => {
  configureBrowserModel({ provider: "groq", key: "fixture-only-not-a-provider-key" });
  for (const status of [401, 429]) {
    const transport = vi.fn(async () => Response.json({ error: { message: "internal provider detail" } }, { status }));
    await expect(interpretBrowserQuestion(input, transport, "browser-groq")).rejects.toMatchObject({
      status, code: "ask_browser_model", message: "The selected model could not complete the request.",
    });
    expect(transport).toHaveBeenCalledOnce();
  }
  const invalid = vi.fn(async () => Response.json({ error: { code: "json_validate_failed" } }, { status: 400 }));
  await expect(interpretBrowserQuestion(input, invalid, "browser-groq")).rejects.toMatchObject({ status: 422 });
  configureBrowserModel({ provider: "off" });
});

it("cancels an in-flight browser search and accepts a valid reply afterward", async () => {
  configureBrowserModel({ provider: "groq", key: "fixture-only-not-a-provider-key" });
  const stop = new AbortController();
  const pending = interpretBrowserQuestion(input, async (_url, options) => {
    const signal = options?.signal;
    if (!signal) throw new Error("Missing request signal.");
    await new Promise((resolve) => { signal.addEventListener("abort", resolve, { once: true }); });
    signal.throwIfAborted();
    throw new Error("Should be cancelled.");
  }, "browser-groq", stop.signal);
  stop.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  const reply = { choices: [{ finish_reason: "stop", message: { role: "assistant", content: '{"view":"forecast"}' } }] };
  await expect(interpretBrowserQuestion(input, async () => Response.json(reply), "browser-groq")).resolves.toEqual({ view: "forecast" });
  configureBrowserModel({ provider: "off" });
});


it("forces the local Groq decision tool for workflow turns but preserves strict cards", async () => {
  configureBrowserModel({ provider: "groq", key: "fixture-only-not-a-provider-key" });
  const transport = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (body.tools) {
      expect(body.tool_choice).toBe("required");
      expect(body.response_format).toBeUndefined();
      return Response.json({ choices: [{ finish_reason: "tool_calls", message: { role: "assistant",
        tool_calls: [{ type: "function", function:{ name:"finish_weather_answer", arguments:'{"message":"Fixture","citations":[]}' } }],
      } }] });
    }
    expect(body.response_format.type).toBe("json_schema");
    return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: '{"ok":true}' } }] });
  });
  const workflow = { ...input, name: "weather_workflow_decision" as const };
  await expect(interpretBrowserQuestion(workflow, transport, "browser-groq")).resolves.toEqual({ action: "finish",message:"Fixture",citations:[] });
  await expect(interpretBrowserQuestion(input, transport, "browser-groq")).resolves.toEqual({ ok: true });
  configureBrowserModel({ provider: "off" });
});

it("keeps separate provider connections and does not invent a Groq rate limit across serial decisions", async () => {
  configureBrowserModel({provider:"groq",key:"fixture-groq-no-production-key"});
  configureBrowserModel({provider:"custom",endpoint:"https://example.test/v1/chat/completions",model:"another-model"});
  try {
    const transport=vi.fn(async(_url: RequestInfo|URL)=>Response.json({choices:[{finish_reason:"stop",message:{role:"assistant",content:'{"view":"forecast"}'}}]}));
    for(let i=0;i<10;i++)await expect(interpretBrowserQuestion(input,transport,"browser-groq")).resolves.toEqual({view:"forecast"});
    expect(transport).toHaveBeenCalledTimes(10);
    expect(transport.mock.calls.every(call=>String(call[0]).startsWith("https://api.groq.com/"))).toBe(true);
  } finally {configureBrowserModel({provider:"off"});}
});
