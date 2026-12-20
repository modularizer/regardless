import { mkdtemp, mkdir, rm, writeFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { createCodexAskAdapter } from "./codex-ask-adapter.mjs";

it("loads the Codex catalog via its existing login and uses a private structured response", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "regardless-codex-fixture-"));
  try {
    const original = join(cwd, "original"), work = join(cwd, "work");
    await mkdir(original);
    await mkdir(work);
    await writeFile(join(original, "auth.json"), "opaque");
    const run = vi.fn(async (_executable, [command, sub], opts) => {
      if (command === "exec" && sub === "--help") return "--ignore-user-config --output-schema --ephemeral --ignore-rules";
      if (command === "login") {
        expect(opts.includeStderr).toBe(true);
        return "Logged in using ChatGPT";
      }
      if (command === "debug") return JSON.stringify({ models: [
        { slug: "gpt-6-fixture", display_name: "GPT-6 Fixture", visibility: "list" },
        { slug: "gpt-hidden", display_name: "Hidden", visibility: "hide" },
      ] });
      return '{"view":"day","date":"2026-12-18","source":"forecast"}';
    });
    const adapter = await createCodexAskAdapter({
      executable: "/fixture/codex", cwd: work, env: { HOME: cwd, PATH: "/usr/bin" },
      source: { CODEX_HOME: original }, run, policyDir: join(cwd, "no-system-policy"),
    });
    expect((await adapter.status()).models).toEqual([{ model: "gpt-6-fixture", label: "GPT-6 Fixture", provider: "OpenAI" }]);
    await expect(readlink(join(work, "codex-home", "auth.json"))).resolves.toBe(join(original, "auth.json"));
    expect(await adapter.run("gpt-6-fixture", { instructions: "Choose a weather card.", schema: {}, input: { question: "How is the day?" } }))
      .toMatchObject({ view: "day" });
    const [, args, opts] = run.mock.calls.at(-1);
    expect(args).toEqual(expect.arrayContaining(["--ignore-user-config", "--ephemeral", "shell_tool", 'permissions.regardless_ask.network.enabled=false']));
    expect(args.join(" ")).not.toContain("How is the day?");
    expect(opts.input).toContain("How is the day?");
    expect(opts.env.HOME).toBe(work);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
