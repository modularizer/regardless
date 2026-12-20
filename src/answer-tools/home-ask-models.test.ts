import { afterEach, describe, expect, it, vi } from "vitest";
import { allowedAskModels, homeAskModels } from "./history-plan-platform.js";
import { planHomeAsk } from "./home-ask-plan.js";

const question = { question: "Choose the weather view.", today: "2026-12-18", selected: "2026-12-18", allowCloud: true };
const card = { view: "day", date: "2026-12-18", source: "forecast", metric: "all" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Home Ask model picker contract", () => {
  it("exposes a verified installed local option even with no model env, without exposing keys", async () => {
    vi.stubEnv("REGARDLESS_HOST_OLLAMA_MODEL", "");
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-secret");
    vi.stubEnv("REGARDLESS_GROQ_API_KEY", "groq-test-secret");
    const fakeOllama = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === "/api/v1/cloud") return Response.json({ disabled: true });
      if (path === "/api/tags") return Response.json({ models: [{ name: "qwen2.5:1.5b" }, { name: "qwen2.5:cloud" }] });
      return Response.json({ model_info: { "general.architecture": "qwen2" }, capabilities: ["completion"] });
    });
    expect(await homeAskModels(fakeOllama)).toEqual({
      models: [
        { id: "host-ollama:qwen2.5:1.5b", label: "qwen2.5:1.5b · Ollama", local: true },
        { id: "host-groq", label: "gpt-oss-20b · Groq" },
        { id: "host-openai", label: "gpt-6-luna" },
      ],
      preferred: "host-ollama:qwen2.5:1.5b",
    });
  });

  it("shows only Ollama and Groq to standard users, and Claude or Codex only to superusers", () => {
    const models = [
      { id: "host-ollama:qwen" },
      { id: "host-groq" },
      { id: "host-openai" },
      { id: "host-claude-code:claude-haiku-5-5" },
      { id: "host-codex-cli:gpt-6.2-luna" },
    ];
    expect(allowedAskModels(models, false).map((model) => model.id)).toEqual(["host-ollama:qwen", "host-groq"]);
    expect(allowedAskModels(models, true).map((model) => model.id)).toEqual([
      "host-ollama:qwen",
      "host-groq",
      "host-openai",
      "host-claude-code:claude-haiku-5-5",
      "host-codex-cli:gpt-6.2-luna",
    ]);
  });

  it("uses the chosen service, rather than silently falling back to another", async () => {
    vi.stubEnv("REGARDLESS_HOST_OLLAMA_MODEL", "qwen3:4b");
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-secret");
    const fetch = vi.fn(async (_url: string, _options: RequestInit) =>
      Response.json({
        status: "completed",
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(card) }] }],
      }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(planHomeAsk({ ...question, model: "host-openai" })).resolves.toMatchObject({ status: "ready", card });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1].body))).toMatchObject({ model: "gpt-6-luna" });
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "");
    await expect(planHomeAsk({ ...question, model: "host-openai" })).resolves.toEqual({ status: "unconfigured" });
    await expect(planHomeAsk({ ...question, model: "some arbitrary model" })).resolves.toEqual({ status: "unconfigured" });
    await expect(planHomeAsk({ ...question, model: "host-claude-code" })).resolves.toEqual({ status: "unconfigured" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
