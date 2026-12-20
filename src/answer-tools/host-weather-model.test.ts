/** Host Ollama contract tested via transport fixtures; no credentials or real records needed. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { hostWeatherModelEnabled, planHistorySearch } from "./history-plan.js";

const local = "http://127.0.0.1:11434";
const today = "2026-12-16";
const question = "What did the thermometer read last Monday?";
const ask = { question, today, allowCloud: false };
const show = { model_info: { "general.architecture": "qwen3" } };
const completion = (changes: Record<string, unknown> = {}) => ({
  done: true,
  done_reason: "stop",
  message: {
    role: "assistant",
    content: JSON.stringify({
      kind: "search",
      date: "2026-12-14",
      metric: "temperature_2m",
      sourceKind: "any",
      startHour: null,
      endHour: null,
      valueChecks: [],
      ...changes,
    }),
  },
});
function enable() {
  vi.stubEnv("REGARDLESS_HOST_OLLAMA_MODEL", "qwen3:4b");
}
afterEach(() => vi.unstubAllEnvs());

describe("host-configured weather interpreter", () => {
  it("bypasses models for understood questions and unconfigured hosts", async () => {
    const transport = vi.fn<typeof fetch>();
    vi.stubEnv("REGARDLESS_HOST_OLLAMA_MODEL", "");
    expect(hostWeatherModelEnabled()).toBe(false);
    await planHistorySearch(ask, transport);
    enable();
    expect(hostWeatherModelEnabled()).toBe(true);
    await planHistorySearch({ ...ask, question: "Temperature yesterday" }, transport);
    await planHistorySearch({ ...ask, question: "What did the thermometer read last Monday at 44.1, -121.3?" }, transport);
    expect(transport).not.toHaveBeenCalled();
  });

  it("checks the daemon and local model before sending a bounded past-weather intent", async () => {
    enable();
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ disabled: true }))
      .mockResolvedValueOnce(Response.json(show))
      .mockResolvedValueOnce(Response.json(completion()));
    const plan = await planHistorySearch({ ...ask, testPrivateCoordinate: [44.05, -121.3] }, transport);
    expect(plan).toMatchObject({ kind: "search", parser: "model", date: "2026-12-14" });
    expect(transport.mock.calls.map(([url]) => url)).toEqual([local + "/api/v1/cloud", local + "/api/show", local + "/api/chat"]);
    expect(transport.mock.calls.map(([, options]) => options?.redirect)).toEqual(["error", "error", "error"]);
    const options = transport.mock.calls[2]?.[1];
    expect(options?.headers).not.toHaveProperty("Authorization");
    const body = JSON.parse(String(options?.body)) as { messages: [{ content: string }, { content: string }]; tools?: unknown };
    expect(body).toMatchObject({
      model: "qwen3:4b",
      stream: false,
      think: false,
      options: { num_ctx: 2048, num_predict: 160 },
      format: { additionalProperties: false, required: expect.arrayContaining(["date", "metric"]) },
    });
    expect(body.tools).toBeUndefined();
    expect(JSON.parse(body.messages[1].content)).toEqual({ question, today });
  });

  it("does not disclose the question when cloud policy or local provenance cannot be verified", async () => {
    enable();
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-opt-in-key");
    const cases = [
      [Response.json({ disabled: false })],
      [Response.json({ error: "unknown route" }, { status: 404 })],
      [Response.json({ disabled: true }), Response.json({ ...show, remote_host: "https://ollama.com" })],
      [Response.json({ disabled: true }), Response.json({ model_info: null })],
    ];
    for (const responses of cases) {
      const transport = vi.fn<typeof fetch>();
      for (const response of responses) transport.mockResolvedValueOnce(response);
      const result = await planHistorySearch({ ...ask, allowCloud: true }, transport);
      expect(result).toMatchObject({ kind: "clarify" });
      expect(transport).toHaveBeenCalledTimes(responses.length);
      expect(
        transport.mock.calls.every(([url, options]) => String(url).startsWith(local) && !String(options?.body).includes(question)),
      ).toBe(true);
    }
  });

  it("rejects unsuitable output and keeps failed local inference from falling back to cloud", async () => {
    enable();
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-opt-in-key");
    for (const response of [
      Response.json(completion({ date: "2099-01-01" })),
      Response.json(completion({ command: "run a tool" })),
      new Response("a".repeat(33_000)),
    ]) {
      const transport = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ disabled: true }))
        .mockResolvedValueOnce(Response.json(show))
        .mockResolvedValueOnce(response);
      expect(await planHistorySearch({ ...ask, allowCloud: true }, transport)).toMatchObject({ kind: "clarify" });
      expect(transport).toHaveBeenCalledTimes(3);
    }
    for (const unsuitable of ["qwen3:cloud", "https://outside.invalid/model", "model; exec"]) {
      vi.stubEnv("REGARDLESS_HOST_OLLAMA_MODEL", unsuitable);
      const transport = vi.fn<typeof fetch>();
      expect(await planHistorySearch({ ...ask, allowCloud: true }, transport)).toMatchObject({ kind: "clarify" });
      expect(transport).not.toHaveBeenCalled();
    }
  });

  it("allows simultaneous UI and MCP inference, but does not queue a third", async () => {
    enable();
    const release: Array<(response: Response) => void> = [];
    const transport = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release.push(resolve);
        }),
    );
    const ui = planHistorySearch(ask, transport);
    const mcp = planHistorySearch(ask, transport);
    expect(await planHistorySearch(ask, transport)).toMatchObject({ kind: "clarify" });
    expect(transport).toHaveBeenCalledTimes(2);
    for (const complete of release) complete(Response.json({ disabled: false }));
    await Promise.all([ui, mcp]);
  });
});
