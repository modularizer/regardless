import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "vitest";
import { discoverHostTools, refreshHostToolInventory } from "./host-tool-inventory.mjs";

test("collects known executable IDs only, without executing, reading config, or retaining host paths", ({ onTestFinished }) => {
  const checkout = mkdtempSync(join(tmpdir(), "regardless-host-inventory-test-"));
  onTestFinished(() => rmSync(checkout, { recursive: true, force: true }));
  const bin = join(checkout, "test-bin");
  const npmBin = join(checkout, "node_modules", ".bin");
  mkdirSync(bin);
  mkdirSync(npmBin, { recursive: true });
  const cmd = process.platform === "win32" ? ".cmd" : "";
  for (const name of ["claude", "codex", "freebuff", "kilocode", "free-pi-cli"])
    writeFileSync(join(bin, name + cmd), "#!not a valid interpreter\nDo not run\n", { mode: 0o755 });
  for (const name of ["other", "freepi"]) writeFileSync(join(npmBin, name + cmd), "not a host CLI", { mode: 0o755 });
  const ids = ["host-claude-code", "host-codex-cli", "host-freebuff", "host-kilo", "host-freepi"];
  assert.deepEqual(discoverHostTools(npmBin, {}, checkout), []);
  assert.deepEqual(discoverHostTools([npmBin, bin, "./relative"].join(delimiter), {}, checkout), ids);
  assert.equal(refreshHostToolInventory({ checkout, path: bin }), true);
  const output = join(checkout, "data", "host-tool-inventory", "tools.json");
  assert.equal(readFileSync(output, "utf8"), JSON.stringify({ version: 1, tools: ids }) + "\n");
  assert.equal(refreshHostToolInventory({ checkout, path: "" }), true);
  assert.deepEqual(JSON.parse(readFileSync(output, "utf8")), {
    version: 1,
    tools: [],
  });
});

test("refuses to mount an inventory symlink or directory with other contents", ({ onTestFinished }) => {
  const checkout = mkdtempSync(join(tmpdir(), "regardless-host-inventory-test-"));
  onTestFinished(() => rmSync(checkout, { recursive: true, force: true }));
  const target = join(checkout, "other");
  const data = join(checkout, "data");
  const directory = join(data, "host-tool-inventory");
  mkdirSync(data);
  mkdirSync(target);
  symlinkSync(target, directory, "junction");
  assert.equal(refreshHostToolInventory({ checkout, path: "" }), false);
  rmSync(directory);
  mkdirSync(directory);
  writeFileSync(join(directory, "should-not-mount"), "private fixture");
  assert.equal(refreshHostToolInventory({ checkout, path: "" }), false);
});

test("finds user and package-manager installs outside the npm launcher PATH", ({ onTestFinished }) => {
  const home = mkdtempSync(join(tmpdir(), "regardless-host-inventory-test-"));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const cmd = process.platform === "win32" ? ".cmd" : "";
  const locations = [
    [join(home, ".local", "bin"), "claude"],
    [join(home, ".volta", "bin"), "codex"],
    [join(home, "custom-pnpm"), "kilo"],
  ];
  for (const [location, name] of locations) {
    mkdirSync(location, { recursive: true });
    writeFileSync(join(location, name + cmd), "not executed", { mode: 0o755 });
  }
  assert.deepEqual(discoverHostTools("", { PNPM_HOME: locations[2][0] }, home),
    ["host-claude-code", "host-codex-cli", "host-kilo"]);
});

test("finds Linux Codex from an editor extension or an inactive Node version", ({ onTestFinished }) => {
  if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch)) return;
  const home = mkdtempSync(join(tmpdir(), "regardless-host-codex-test-"));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const arch = process.arch === "arm64" ? "arm64" : "x86_64";
  const extension = join(home, ".vscode", "extensions", "openai.chatgpt-25.11.0", "bin", "linux-" + arch);
  mkdirSync(extension, { recursive: true });
  writeFileSync(join(extension, "codex"), "not executed", { mode: 0o755 });
  assert.deepEqual(discoverHostTools("", {}, home), ["host-codex-cli"]);
  rmSync(join(extension, "codex"));
  const nvm = join(home, ".nvm", "versions", "node", "v22.20.0", "bin");
  mkdirSync(nvm, { recursive: true });
  writeFileSync(join(nvm, "codex"), "not executed", { mode: 0o755 });
  assert.deepEqual(discoverHostTools("", {}, home), ["host-codex-cli"]);
});
