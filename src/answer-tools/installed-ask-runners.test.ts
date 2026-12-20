import { describe, expect, it } from "vitest";
import { claudeQuestionArgs, installedAskRunnerChoices, runInstalledAskQuestion } from "./installed-ask-runners.js";
import type { ParserRequest } from "./history-plan-platform.js";

const caller = { owner: true, approvedClaudeFingerprint: "a".repeat(64) };
const config: ParserRequest = {
  name: "weather_card_intent",
  schema: { type: "object" },
  instructions: "Return weather JSON.",
  input: { question: "--tools Bash; deliberately untrusted", today: "2026-12-18" },
};
const env = { PATH: "/fixture/bin", REGARDLESS_ASK_CLAUDE_ENABLED: "1", REGARDLESS_ASK_CLAUDE_API_KEY: "example-key-012345678901" };
const binary = async (names: readonly string[]) => ({ path: "/fixture/bin/" + names[0]!, fingerprint: caller.approvedClaudeFingerprint });
const flags = [
  "--bare",
  "--tools",
  "--disallowedTools",
  "--strict-mcp-config",
  "--mcp-config",
  "--effort",
  "--max-turns",
  "--max-budget-usd",
  "--no-session-persistence",
  "--setting-sources",
].join(" ");
const options = {
  env,
  find: binary,
  async unmanaged() {
    return true;
  },
  async invoke(_path: string, args: string[], _stdin: string, _credential?: string) {
    if (args[0] === "--version") return { stdout: "2.1.280 (Claude Code)" };
    if (args[0] === "--help") return { stdout: flags };
    return {
      stdout: JSON.stringify({ type: "result", subtype: "success", is_error: false, result: JSON.stringify({ component: "forecast" }) }),
    };
  },
};

describe("installed Ask question providers", () => {
  it("does not reveal detector results to non-owners, or call tools with no consent", async () => {
    let calls = 0;
    const gated = {
      ...options,
      async find() {
        calls++;
        return null;
      },
    };
    expect(await installedAskRunnerChoices({ owner: false }, gated)).toEqual([]);
    await expect(runInstalledAskQuestion("host-claude-code", config, { owner: false }, gated)).rejects.toThrow();
    expect(calls).toBe(0);
  });
  it("keeps all clients except the explicitly approved, pinned tool-free path disabled", async () => {
    const results = await installedAskRunnerChoices(caller, options);
    expect(results.filter((row) => row.available).map((row) => row.id)).toEqual(["host-claude-code"]);
    expect(results.filter((row) => !row.available)).toHaveLength(1);
    expect((await installedAskRunnerChoices({ owner: true }, options)).every((row) => !row.available)).toBe(true);
    await expect(runInstalledAskQuestion("host-codex-cli", config, caller, options)).rejects.toThrow();
  });
  it("passes adversarial question strings only through stdin, with no tools or sessions", async () => {
    const args = claudeQuestionArgs(config);
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--disallowedTools") + 1]).toBe("*");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
    expect(args.join(" ")).not.toContain(config.input.question);
    const inspect = {
      ...options,
      async invoke(path: string, args: string[], stdin: string, credential?: string) {
        if (args[0] === "--version" || args[0] === "--help") return options.invoke(path, args, stdin, credential);
        expect(path).toBe("/fixture/bin/claude");
        expect(JSON.parse(stdin)).toEqual(config.input);
        expect(credential).toBe(env.REGARDLESS_ASK_CLAUDE_API_KEY);
        return options.invoke(path, args, stdin, credential);
      },
    };
    expect(await runInstalledAskQuestion("host-claude-code", config, caller, inspect)).toEqual({ component: "forecast" });
  });
});
