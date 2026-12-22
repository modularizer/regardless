import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createFreepiAskAdapter } from "./freepi-ask-adapter.mjs";

it("only sends the selected free model to a fresh private terminal, not the host home", async () => {
  if (process.platform === "win32") return;
  const root = await mkdtemp(join(tmpdir(), "regardless-freepi-test-"));
  try {
    const home = join(root, "home"), cwd = join(root, "bridge");
    const agent = join(home, ".free-pi", "agent");
    await mkdir(agent, { recursive: true, mode: 0o700 });
    await mkdir(cwd);
    const login = join(agent, "credentials.json");
    await writeFile(login, "opaque fixture only", { mode: 0o600 });
    await writeFile(join(agent, "mcp.json"), "must not load");
    const model = "deepseek/deepseek-v4-flash";
    const run = vi.fn(async (executable, args, opts) => {
      if (args[0] === "--version") return "free-pi-cli 0.6.40\n";
      expect(executable).toBe("python3");
      expect(opts.env).not.toHaveProperty("OPENAI_API_KEY");
      expect(opts.env.HOME).not.toBe(home);
      expect(opts.gracefulKill).toBe(true);
      const isolated = join(opts.env.HOME, ".free-pi", "agent");
      await expect(readFile(join(isolated, "credentials.json"), "utf8")).resolves.toBe("opaque fixture only");
      await expect(readFile(join(isolated, "mcp.json"))).rejects.toMatchObject({ code: "ENOENT" });
      const spec = JSON.parse(opts.input);
      if (!spec.prompt) return JSON.stringify({ status: "ready", models: [{ model, label: "DeepSeek V4 Flash", provider: "DeepSeek" }] });
      expect(spec.argv).toEqual(["/fixture/free-pi-cli", "--new", "--model", model]);
      expect(spec.prompt).toContain("Show tomorrow");
      return JSON.stringify({ status: "done", result: { view: "day", date: "2026-12-19" } });
    });
    const adapter = await createFreepiAskAdapter({
      executable: "/fixture/free-pi-cli", cwd, env: { HOME: home, PATH: "/usr/bin", OPENAI_API_KEY: "not forwarded" }, run,
    });
    expect((await adapter.status()).models[0].model).toBe(model);
    await expect(adapter.run("paid-model", { name: "weather_card_intent" })).rejects.toThrow();
    await expect(adapter.run(model, { name: "weather_card_intent", instructions: "Select a card.", schema: {},
      input: { question: "Show tomorrow" } })).resolves.toEqual({ view: "day", date: "2026-12-19" });
    expect(await readFile(login, "utf8")).toBe("opaque fixture only");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
