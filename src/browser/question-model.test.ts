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


it("sends Groq workflows in JSON mode but preserves strict decoding for ordinary cards", async () => {
  configureBrowserModel({ provider: "groq", key: "fixture-only-not-a-provider-key" });
  const transport = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (body.response_format.type === "json_schema" && body.response_format.json_schema.name === "weather_workflow_decision")
      return Response.json({ error: { code: "invalid_request_error" } }, { status: 400 });
    return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: '{"ok":true}' } }] });
  });
  const workflow = { ...input, name: "weather_workflow_decision" as const };
  await expect(interpretBrowserQuestion(workflow, transport, "browser-groq")).resolves.toEqual({ ok: true });
  await expect(interpretBrowserQuestion(input, transport, "browser-groq")).resolves.toEqual({ ok: true });
  expect(transport.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).response_format.type))
    .toEqual(["json_object", "json_schema"]);
  configureBrowserModel({ provider: "off" });
});
