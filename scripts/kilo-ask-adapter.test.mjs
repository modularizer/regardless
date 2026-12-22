import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createKiloAskAdapter, kiloAskEnv, parseKiloWeatherResult } from "./kilo-ask-adapter.mjs";

const roots = [];
afterEach(() => Promise.all(roots.splice(0).map(root => rm(root, { force: true, recursive: true }))));
const version = "7.10.0";
const card = { view: "day", date: "2026-12-19" };

async function mock({ unsafe = false } = {}) {
  const cwd = await mkdtemp(join(tmpdir(), "kilo-adapter-test-"));
  roots.push(cwd);
  const run = vi.fn(async (_executable, command) => {
    if (command.includes("--version")) return version;
    if (command[0] === "debug") return JSON.stringify({
      name: "weather-ask", mode: "primary", steps: 1,
      permission: [{ permission: "*", pattern: "*", action: "deny" }],
      tools: { bash: unsafe, read: false, write: false },
    });
    return [
      { type: "text", part: { text: JSON.stringify(card) } },
      { type: "step_finish", part: { reason: "stop", cost: 0, model: { providerID: "kilo", modelID: "google/gemma-4-26b-a4b-it:free" } } },
    ].map(event => JSON.stringify(event)).join("\n");
  });
  const adapter = await createKiloAskAdapter({ executable: "/test/kilo", cwd, run, unmanaged: async () => true, fetcher: async () => Response.json({ data: [{id:"google/gemma-4-26b-a4b-it:free",isFree:true,pricing:{prompt:"0",completion:"0",request:"0"}}, {id:"google/paid"}] }) });
  return { adapter, run };
}

it("uses only the free Kilo CLI model, validates no tools, and passes prompt on stdin", async () => {
  const { adapter, run } = await mock();
  const { models } = await adapter.status();
  expect(models).toEqual([
    { model: "kilo/google/gemma-4-26b-a4b-it:free", label: "google/gemma-4-26b-a4b-it:free", provider: "Google" },
    { model: "kilo/kilo-auto/free", label: "Auto Free (router)", provider: "Kilo Gateway" },
  ]);
  await expect(adapter.run(models[0].model, {
    name: "weather_card_intent", instructions: "Weather only.", input: { question: "Tomorrow?" }, schema: {},
  })).resolves.toEqual(card);
  const [, argv, options] = run.mock.calls.at(-1);
  expect(argv).toContain("--pure");
  expect(argv).not.toContain("Tomorrow?");
  expect(options.input).toContain("Tomorrow?");
  expect(options.env.HOME).toBe(options.cwd);
  await expect(adapter.run("kilo/paid", { name: "weather_card_intent" })).rejects.toThrow();
});

it("refuses active tools, tool events, and inherited credential values", async () => {
  const { adapter, run } = await mock({ unsafe: true });
  expect((await adapter.status()).models).toEqual([]);
  expect(run.mock.calls.every(([, args]) => args[0] !== "run")).toBe(true);
  expect(() => parseKiloWeatherResult('{"type":"tool_use","part":{"tool":"bash"}}')).toThrow();
  const env = kiloAskEnv("/tmp/example-work", { KILO_API_KEY: "secret", OPENAI_API_KEY: "other", HOME: "/home/real" });
  expect(env.KILO_API_KEY).toBeUndefined();
  expect(env.OPENAI_API_KEY).toBeUndefined();
  expect(env.HOME).toBe("/tmp/example-work");
});
