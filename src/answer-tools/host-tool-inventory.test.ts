import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { detectedHostTools, parseHostToolIds, parseHostToolInventory } from "./host-tool-inventory.js";
import { installedAskRunnerChoices, runInstalledAskQuestion } from "./installed-ask-runners.js";

it("accepts only known IDs and refuses files that are symlinks, missing, or oversized", async () => {
  const root = await mkdtemp(join(tmpdir(), "regardless-tool-read-"));
  try {
    const path = join(root, "inventory");
    const text = JSON.stringify({
      version: 1,
      tools: ["host-claude-code", "host-codex-cli"],
    });
    await writeFile(path, text);
    expect([...(await detectedHostTools(path))]).toEqual(["host-claude-code", "host-codex-cli"]);
    const link = join(root, "link");
    await symlink(path, link);
    expect([...(await detectedHostTools(link))]).toEqual([]);
    await writeFile(path, text.padEnd(600, " "));
    expect([...(await detectedHostTools(path))]).toEqual([]);
    expect([...(await detectedHostTools(join(root, "missing")))]).toEqual([]);
    expect([...parseHostToolInventory('{"version":1,"tools":["host-fake"]}')]).toEqual([]);
    expect([...parseHostToolInventory('{"version":1,"tools":[],"path":"/private"}')]).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("carries only allowlisted IDs from the launcher, without requiring a readable bind mount", async () => {
  expect([...(await detectedHostTools("/missing", "host-claude-code,host-codex-cli"))]).toEqual([
    "host-claude-code",
    "host-codex-cli",
  ]);
  expect([...parseHostToolIds("-")]).toEqual([]);
  expect([...parseHostToolIds("host-codex-cli,/home/private")]).toEqual([]);
  expect([...parseHostToolIds("host-codex-cli,host-codex-cli")]).toEqual([]);
});

it("never makes launcher-host tools runnable or shows inventory before owner authentication", async () => {
  const hostTools = vi.fn(async () => new Set(["host-claude-code", "host-freepi"]));
  const find = vi.fn(async () => null);
  const invoke = vi.fn(async () => ({ stdout: "not invoked" }));
  const fixture = {
    hostTools,
    find,
    invoke,
    env: {
      PATH: "/container/bin",
      REGARDLESS_ASK_CLAUDE_ENABLED: "1",
      REGARDLESS_ASK_CLAUDE_API_KEY: "credential-fixture-is-not-real",
    },
  };
  expect(await installedAskRunnerChoices({ owner: false }, fixture)).toEqual([]);
  expect(hostTools).not.toHaveBeenCalled();
  expect(find).not.toHaveBeenCalled();

  expect(await installedAskRunnerChoices({ owner: true }, fixture)).toEqual([
    {
      id: "host-claude-code",
      label: "Claude Code",
      available: false,
      hostDetected: true,
      reason: "Found on the Docker host, but not runnable inside Regardless.",
    },
    {
      id: "host-freepi",
      label: "Freepi",
      available: false,
      hostDetected: true,
      reason: "Found on the Docker host, but not runnable inside Regardless.",
    },
  ]);
  expect(find).toHaveBeenCalledWith(["claude"], "/container/bin");
  const parser = {
    name: "weather_card_intent" as const,
    instructions: "Return JSON.",
    schema: {},
    input: { question: "test", today: "2026-12-18" },
  };
  // The runner rejects before using the prompt if its executable does not exist in the app.
  await expect(runInstalledAskQuestion("host-claude-code", parser, { owner: true }, fixture)).rejects.toThrow("not ready");
  expect(invoke).not.toHaveBeenCalled();
});
