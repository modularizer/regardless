import { afterEach, expect, test, vi } from "vitest";
import {
  decodeHostOllamaModelId,
  discoverHostWeatherModels,
  hostOllamaModelId,
  runHostWeatherModel,
} from "./host-weather-model.js";

const ollama = "http://127.0.0.1:11434";
const planner = { instructions: "Return JSON.", schema: {}, question: "Weather tomorrow?", today: "2026-12-18" };
const localChat = { model_info: { "general.architecture": "qwen3" }, capabilities: ["completion"] };
function stub(routes: Record<string, (input?: RequestInit) => Response>) {
  return vi.fn<typeof fetch>().mockImplementation(async (value, input) => {
    expect(String(value).startsWith(ollama + "/")).toBe(true);
    expect(input?.redirect).toBe("error");
    return routes[new URL(String(value)).pathname]?.(input) ?? new Response("", { status: 404 });
  });
}
const showName = (input?: RequestInit) => (JSON.parse(String(input?.body)) as { model: string }).model;
const allow = () => Response.json({ disabled: true });
afterEach(() => vi.unstubAllEnvs());

test("discovers only local Qwen completion models even with no owner environment configured", async () => {
  vi.stubEnv("REGARDLESS_HOST_OLLAMA_MODEL", "");
  const transport = stub({
    "/api/v1/cloud": allow,
    "/api/tags": () =>
      Response.json({
        models: [
          { model: "qwen2.5:1.5b" },
          { name: "qwen3:4b" },
          { model: "qwen3:cloud" },
          { model: "qwen3:123b", remote_host: "outside" },
          { model: "qwen3:embedding" },
          { model: "qwen2.5:dead" },
          { model: "qwen3:wrong" },
          { model: "llama3.2:3b" },
        ],
      }),
    "/api/show": (input) => {
      const name = showName(input);
      if (name.endsWith(":dead")) return Response.json({}, { status: 404 });
      if (name.endsWith(":wrong")) return Response.json({ ...localChat, model_info: { "general.architecture": "llama" } });
      return Response.json(localChat);
    },
  });
  expect(await discoverHostWeatherModels(transport)).toEqual(["qwen2.5:1.5b", "qwen3:4b"]);
  expect(transport.mock.calls.map(([url]) => String(url).slice(ollama.length))).toEqual([
    "/api/v1/cloud",
    "/api/tags",
    "/api/show",
    "/api/show",
    "/api/show",
    "/api/show",
  ]);
  expect(transport.mock.calls.some(([url]) => String(url).endsWith("/api/chat"))).toBe(false);
});

test("keeps a verified explicit local model; daemon and policy failures don't claim an install", async () => {
  vi.stubEnv("REGARDLESS_HOST_OLLAMA_MODEL", "my-private-llama:local");
  const transport = stub({
    "/api/v1/cloud": allow,
    "/api/show": () => Response.json({ ...localChat, model_info: { "general.architecture": "llama" } }),
  });
  expect(await discoverHostWeatherModels(transport)).toEqual(["my-private-llama:local"]);
  const unsafe = stub({ "/api/v1/cloud": () => Response.json({ disabled: false }) });
  expect(await discoverHostWeatherModels(unsafe)).toEqual([]);
  expect(unsafe).toHaveBeenCalledTimes(1);
  expect(await discoverHostWeatherModels(stub({}))).toEqual([]);
});

test("a discovered choice routes to the exact model and re-verifies before sending the question", async () => {
  vi.stubEnv("REGARDLESS_HOST_OLLAMA_MODEL", "");
  const model = decodeHostOllamaModelId(hostOllamaModelId("qwen3:4b"));
  expect(model).toBe("qwen3:4b");
  expect(decodeHostOllamaModelId("host-ollama:qwen3:cloud")).toBeUndefined();
  expect(decodeHostOllamaModelId("host-ollama:llama3.2:3b")).toBeUndefined();
  const remote = stub({
    "/api/v1/cloud": allow,
    "/api/show": () => Response.json({ ...localChat, remote_model: "cloud-model" }),
  });
  await expect(runHostWeatherModel(planner, remote, model)).rejects.toThrow(/not an installed local chat model/);
  expect(remote).toHaveBeenCalledTimes(2);
  const valid = stub({
    "/api/v1/cloud": allow,
    "/api/show": (input) => {
      expect(showName(input)).toBe("qwen3:4b");
      return Response.json(localChat);
    },
    "/api/chat": (input) => {
      expect(showName(input)).toBe("qwen3:4b");
      return Response.json({ done: true, message: { role: "assistant", content: '{"ok":true}' } });
    },
  });
  await expect(runHostWeatherModel(planner, valid, model)).resolves.toEqual({ ok: true });
});

test("bounds candidate inspection before chat and rejects models without completion", async () => {
  vi.stubEnv("REGARDLESS_HOST_OLLAMA_MODEL", "");
  const transport = stub({
    "/api/v1/cloud": allow,
    "/api/tags": () => Response.json({ models: Array.from({ length: 20 }, (_, i) => ({ model: "qwen3:" + i })) }),
    "/api/show": () => Response.json({ ...localChat, capabilities: ["embedding"] }),
  });
  expect(await discoverHostWeatherModels(transport)).toEqual([]);
  expect(transport).toHaveBeenCalledTimes(10);
});

test("uses and discovers local models with the current Ollama /api/status policy", async () => {
  const calls: string[] = [];
  let disabled = true;
  const read: typeof fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    if (path === "/api/v1/cloud") return new Response(null, { status: 404 });
    if (path === "/api/status") return Response.json({ cloud: { disabled, source: "env" } });
    if (path === "/api/tags") return Response.json({ models: [{ name: "qwen2.5:1.5b" }] });
    if (path === "/api/show") return Response.json({ model_info: { "general.architecture": "qwen2" }, capabilities: ["completion"] });
    if (path === "/api/chat") return Response.json({ done: true, message: { role: "assistant", content: "{}" } });
    throw new Error("Unexpected route");
  };
  const input = { instructions: "Choose a local weather view", schema: {}, question: "weather", today: "2026-12-18" };
  expect(await discoverHostWeatherModels(read)).toContain("qwen2.5:1.5b");
  await expect(runHostWeatherModel(input, read, "qwen2.5:1.5b")).resolves.toEqual({});
  expect(calls).toContain("/api/chat");
  disabled = false;
  calls.length = 0;
  expect(await discoverHostWeatherModels(read)).toEqual([]);
  await expect(runHostWeatherModel(input, read, "qwen2.5:1.5b")).rejects.toThrow("cloud features");
  expect(calls).not.toContain("/api/chat");
});
