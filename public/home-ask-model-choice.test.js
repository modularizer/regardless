import { describe, expect, it } from "vitest";
import { askModelAllowed, resolveAskModel } from "./home-ask.js";

const qwen = "host-ollama:qwen2.5:1.5b";
const haiku = "host-claude-code:claude-haiku-5-5";
const sonnet = "host-claude-code:claude-sonnet-5-5";
const codex = "host-codex-cli:gpt-6.2-luna";
const groq = "host-groq";
const cloud = { cloud: true };
const choices = new Map([
  [qwen, { local: true }],
  [sonnet, cloud],
]);

describe("Ask model choice", () => {
  it("does not treat pending or empty discovery as explicitly turning AI off", () => {
    expect(resolveAskModel(new Map(), null, undefined, false)).toEqual({ state: "checking", id: "" });
    expect(resolveAskModel(new Map(), null, undefined, true)).toEqual({ state: "unselected", id: "" });
  });

  it("picks a verified local model first unless AI was explicitly turned off", () => {
    expect(resolveAskModel(choices, null, sonnet, true)).toMatchObject({ id: qwen, automatic: true, local: true });
    expect(resolveAskModel(choices, "", qwen, true)).toEqual({ state: "off", id: "" });
  });

  it("keeps saved usable choices, but picks an available model if the saved one goes away", () => {
    expect(resolveAskModel(choices, sonnet, qwen, true)).toEqual({ state: "ready", id: sonnet });
    expect(resolveAskModel(new Map([[qwen, { local: true }]]), sonnet, qwen, true)).toMatchObject({
      state: "ready",
      id: qwen,
      automatic: true,
    });
  });

  it("uses configured Groq, then a ready subscription model when nothing works locally", () => {
    expect(
      resolveAskModel(
        new Map([
          [sonnet, cloud],
          [groq, cloud],
        ]),
        null,
        null,
        true,
      ),
    ).toMatchObject({ id: groq, automatic: true, local: false });
    expect(
      resolveAskModel(
        new Map([
          [sonnet, cloud],
          [haiku, cloud],
        ]),
        null,
        undefined,
        true,
      ),
    ).toMatchObject({ id: haiku, automatic: true, local: false });
    expect(resolveAskModel(new Map([[codex, cloud]]), null, undefined, true)).toMatchObject({ id: codex, automatic: true, local: false });
  });

  it("shows Claude, Codex and OpenAI only to a superuser, and Ollama or Groq to everyone", () => {
    for (const id of [qwen, groq, "session-groq"]) {
      expect(askModelAllowed(id, false)).toBe(true);
      expect(askModelAllowed(id, true)).toBe(true);
    }
    for (const id of ["host-claude-code:claude-haiku-5-5", "host-codex-cli:gpt-6.2-luna", "host-openai", "browser-remote:user"])
      expect(askModelAllowed(id, false)).toBe(false);
    expect(askModelAllowed("host-claude-code:claude-haiku-5-5", true)).toBe(true);
    expect(askModelAllowed("host-codex-cli:gpt-6.2-luna", true)).toBe(true);
  });

  it("allows ready device AI and automatically selects configured Groq on the static browser build", () => {
    for (const id of ["browser-device", "browser-groq"]) {
      expect(askModelAllowed(id, false, true)).toBe(true);
      expect(askModelAllowed(id, true, false)).toBe(false);
    }
    expect(askModelAllowed("browser-remote:custom", false, true)).toBe(false);
    const available = new Map([["browser-groq", cloud]]);
    expect(resolveAskModel(available, null, undefined, true)).toMatchObject({ id: "browser-groq", automatic: true });
    expect(resolveAskModel(available, "", undefined, true)).toEqual({ state: "off", id: "" });
    available.set("browser-device", { local: true });
    expect(resolveAskModel(available, null, undefined, true)).toMatchObject({ id: "browser-device", local: true });
  });

  it("requires selection for pay-as-you-go and custom endpoints", () => {
    for (const id of ["host-openai", "browser-remote:user"]) {
      const only = new Map([[id, cloud]]);
      expect(resolveAskModel(only, null, id, true)).toEqual({ state: "unselected", id: "" });
      expect(resolveAskModel(only, id, undefined, true)).toEqual({ state: "ready", id });
    }
  });

  it("migrates an old family alias only when there is exactly one detected match", () => {
    expect(resolveAskModel(choices, "host-claude-code:sonnet", qwen, true)).toEqual({ state: "ready", id: sonnet });
    const multiple = new Map([...choices, ["host-claude-code:claude-sonnet-5-0", cloud]]);
    expect(resolveAskModel(multiple, "host-claude-code:sonnet", qwen, true)).toMatchObject({ id: qwen, automatic: true });
  });
});
